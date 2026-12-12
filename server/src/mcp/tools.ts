/**
 * MCP tool logic, independent of the transport so it can be tested directly. Each tool returns
 * `{ json, text }`: structured output plus a short human summary. Every output carries
 * CoinGecko attribution and the Oasis disclaimer (CLAUDE.md section 10).
 */
import {
  ATTRIBUTION,
  DISCLAIMER,
  isSolanaAddress,
  rulebookHash,
  isStarterRuleId,
  ruleSchema,
  STARTER_RULES,
  type Rule,
} from '@oasis/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { gradePosition, latestGrades } from '../agents/grade.js';
import type { AgentModels, LlmProvider } from '../agents/llm.js';
import { rulebookPda, type RulebookOnChain } from '../chain/client.js';
import { PublicKey } from '@solana/web3.js';
import { CoinGeckoError } from '../coingecko/client.js';
import { MAX_TRADE_PAGES } from '../coingecko/endpoints.js';
import type { CoinGeckoClient } from '../coingecko/client.js';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { rules, snapshots } from '../db/schema.js';
import { snapshotPositions } from '../features/snapshot.js';
import { buildPositions } from '../ingest/positions.js';
import { replacePositions } from '../ingest/store.js';
import { loadTrades, syncTrades, MAX_LOOKBACK_DAYS } from '../ingest/syncTrades.js';
import { silentLogger, type Logger } from '../log.js';
import { loadAnalyzed } from '../patterns/analyze.js';
import { reviewRules } from '../patterns/backtest.js';

/** Latest closed positions used to review accepted rules. */
export const REVIEW_POSITIONS = 50;
import type { CommitRequest } from './check.js';
import { analyzeWallet, type WalletAnalysis } from '../patterns/analyze.js';

export interface OasisDeps {
  db: Db;
  cg: CoinGeckoClient;
  config: Config;
  /** Absent when no LLM key is configured: grading is skipped and reported. */
  llm?: { llm: LlmProvider; models: AgentModels };
  log?: Logger;
  /** Durable write point after each grade (PGlite). */
  checkpoint?: () => Promise<void>;
  now?: () => number;
  /** On-chain reads (devnet). Absent when no program is configured. */
  chain?: {
    readRulebook(wallet: string): Promise<RulebookOnChain | null>;
    /** Next verdict sequence number on-chain (= verdicts committed for this wallet). */
    nextSeq?(wallet: string): Promise<number>;
  };
  /** Commit a verdict on devnet with the agent key. Absent when commits are not configured. */
  commit?: (req: CommitRequest) => Promise<{ seq: number; signature: string; pda: string }>;
}

export interface ToolResult<T = Record<string, unknown>> {
  json: T & { attribution: string; disclaimer: string };
  text: string;
}

/** A user-facing failure with a clear message (bad address, CoinGecko down, rate limit). */
export class ToolError extends Error {
  override name = 'ToolError';
  constructor(
    message: string,
    readonly code: 'invalid_address' | 'invalid_input' | 'coingecko' | 'rate_limit',
  ) {
    super(message);
  }
}

const stamp = <T extends object>(json: T) => ({
  ...json,
  attribution: ATTRIBUTION,
  disclaimer: DISCLAIMER,
});

const usd = (v: number | null) =>
  v === null ? 'missing' : `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`;
const pct = (v: number | null) => (v === null ? 'missing' : `${Math.round(v * 100)}%`);

export function assertWallet(wallet: string): void {
  if (!isSolanaAddress(wallet)) {
    throw new ToolError(
      `"${wallet}" is not a valid Solana address (base58, 32 bytes). Check the address and try again.`,
      'invalid_address',
    );
  }
}

/** Turn CoinGecko client errors into clear tool errors. Other errors pass through. */
export function toToolError(e: unknown): unknown {
  if (e instanceof CoinGeckoError) {
    if (e.kind === 'rate_limit') {
      return new ToolError(
        'CoinGecko rate limit reached after retries. Wait a minute and call the tool again.',
        'rate_limit',
      );
    }
    return new ToolError(
      `CoinGecko request failed (${e.kind}${e.status ? ` ${e.status}` : ''}). Try again shortly.`,
      'coingecko',
    );
  }
  return e;
}

export function signingUrl(
  config: Config,
  wallet: string,
  add: string[],
  remove: string[] = [],
): string | null {
  if (!config.PUBLIC_BASE_URL) return null;
  const u = new URL('/sign', config.PUBLIC_BASE_URL);
  u.searchParams.set('wallet', wallet);
  if (add.length) u.searchParams.set('add', add.join(','));
  if (remove.length) u.searchParams.set('remove', remove.join(','));
  return u.toString();
}

export type Progress = (stage: string, done: number, total: number) => Promise<void>;

export interface AnalyzeInput {
  wallet: string;
  lookback_days?: number;
  max_positions?: number;
}

/** Patterns shown as "weakest" need at least this many positions; thinner bands overstate. */
export const TOP_PATTERN_MIN_N = 3;

const STAGES = ['sync', 'positions', 'features', 'grades', 'patterns'] as const;

/**
 * analyze_wallet: sync, positions, features, grades, patterns, proposals, backtests, scoreboard.
 * Snapshots and grades already stored are reused, so a repeat call only does new work. Grading
 * stops at a time budget (free LLM tiers are slow) and says how many positions remain.
 */
export async function analyzeWalletTool(
  deps: OasisDeps,
  input: AnalyzeInput,
  progress: Progress = async () => {},
): Promise<ToolResult> {
  const { db, cg, config } = deps;
  const log = deps.log ?? silentLogger;
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  assertWallet(input.wallet);
  const lookback = Math.min(input.lookback_days ?? MAX_LOOKBACK_DAYS, MAX_LOOKBACK_DAYS);
  const maxPositions = input.max_positions ?? 50;
  if (!(lookback >= 1) || !(maxPositions >= 1)) {
    throw new ToolError('lookback_days and max_positions must be at least 1.', 'invalid_input');
  }
  const step = (i: number) => progress(STAGES[i] as string, i, STAGES.length);

  try {
    await step(0);
    const sync = await syncTrades(db, cg, input.wallet, { lookbackDays: lookback, now: now() });

    await step(1);
    const trades = await loadTrades(db, input.wallet);
    const build = buildPositions(input.wallet, trades);
    await replacePositions(db, input.wallet, build.positions);
    if (!trades.length) {
      return {
        json: stamp({
          wallet: input.wallet,
          lookback_days: lookback,
          swaps: 0,
          closed_positions: 0,
          message: `No swaps found for this wallet in the last ${lookback} days, so there is nothing to analyze.`,
        }),
        text:
          `No swaps found for ${input.wallet} in the last ${lookback} days on Solana, so there ` +
          `is nothing to analyze.\n${ATTRIBUTION}. ${DISCLAIMER}`,
      };
    }

    // Most recent closed positions, up to max_positions.
    const closed = build.positions
      .filter((p) => p.status === 'CLOSED')
      .sort((a, b) => b.entry_ts - a.entry_ts)
      .slice(0, maxPositions);
    const ids = closed.map((p) => p.id);

    await step(2);
    const haveSnap = ids.length
      ? new Set(
          (
            await db
              .select({ id: snapshots.position_id })
              .from(snapshots)
              .where(and(inArray(snapshots.position_id, ids), eq(snapshots.kind, 'ENTRY')))
          ).map((r) => r.id),
        )
      : new Set<string>();
    const needSnap = ids.filter((id) => !haveSnap.has(id));
    if (needSnap.length) {
      await snapshotPositions(db, cg, input.wallet, { log, positionIds: needSnap, now: now() });
    }

    await step(3);
    const graded = await latestGrades(db, ids);
    const snapped = new Set(
      ids.length
        ? (
            await db
              .select({ id: snapshots.position_id })
              .from(snapshots)
              .where(inArray(snapshots.position_id, ids))
          ).map((r) => r.id)
        : [],
    );
    const toGrade = ids.filter((id) => snapped.has(id) && !graded.has(id));
    let newlyGraded = 0;
    let gradeFailures = 0;
    let gradingNote: string | null = null;
    let dailyLimit = false;
    if (!deps.llm) {
      gradingNote = 'No LLM key configured, so positions were not graded.';
    } else {
      const deadline = Date.now() + config.GRADE_BUDGET_SECONDS * 1000;
      for (const id of toGrade) {
        if (Date.now() > deadline) break;
        try {
          await gradePosition(db, deps.llm.llm, deps.llm.models, id, { log, now: now() });
          newlyGraded++;
          await deps.checkpoint?.();
        } catch (e) {
          gradeFailures++;
          log.warn('grade failed', { position_id: id, error: (e as Error).message });
          if (/daily token limit/.test((e as Error).message)) {
            dailyLimit = true;
            break;
          }
        }
        await progress('grades', newlyGraded, toGrade.length);
      }
    }
    const ungraded = toGrade.length - newlyGraded;
    if (deps.llm && ungraded > 0) {
      gradingNote =
        `${ungraded} positions are not graded yet (${dailyLimit ? 'daily LLM token limit reached' : 'time budget or failures'}). ` +
        'Call analyze_wallet again to continue; stored grades are reused.';
    }

    await step(4);
    const a = await analyzeWallet(
      db,
      input.wallet,
      {
        minN: config.PATTERN_MIN_N,
        maxWinRate: config.PATTERN_MAX_WIN_RATE,
        maxPositions,
      },
      now(),
    );
    return summarise(config, a, {
      lookback,
      swaps: sync.fetched,
      complete_from: sync.capped ? sync.from : null,
      anomalous_excluded: build.stats.anomalous_excluded,
      open_or_partial:
        build.positions.length - build.positions.filter((p) => p.status === 'CLOSED').length,
      grading: {
        reused: ids.length - toGrade.length,
        newly_graded: newlyGraded,
        failures: gradeFailures,
        ungraded,
        note: gradingNote,
      },
    });
  } catch (e) {
    throw toToolError(e);
  }
}

function summarise(
  config: Config,
  a: WalletAnalysis,
  extra: {
    lookback: number;
    swaps: number;
    /** Set when the page cap stopped the sync: swaps are complete only from this time on. */
    complete_from: number | null;
    anomalous_excluded: number;
    open_or_partial: number;
    grading: Record<string, unknown> & { note: string | null };
  },
): ToolResult {
  const top = a.mined.stats
    .filter((s) => s.n >= TOP_PATTERN_MIN_N)
    .sort((x, y) => (x.win_rate ?? 1) - (y.win_rate ?? 1) || y.n - x.n)
    .slice(0, 3);
  const proposed = a.proposed.map((p) => ({
    rule: p.rule,
    pattern_n: p.pattern.n,
    backtest: p.backtest,
  }));
  const url = signingUrl(
    config,
    a.wallet,
    a.proposed.map((p) => p.rule.id),
  );
  const s = a.scoreboard;

  const lines = [
    extra.complete_from === null
      ? `Oasis analysis of ${a.wallet} (last ${extra.lookback} days, ${extra.swaps} swaps).`
      : `Oasis analysis of ${a.wallet} (most recent ${extra.swaps} swaps, since ` +
        `${new Date(extra.complete_from * 1000).toISOString().slice(0, 16)} UTC). This wallet swaps ` +
        `more than Oasis fetches in one run (${MAX_TRADE_PAGES * 300} swaps), so older swaps in the ` +
        `${extra.lookback}-day lookback were not fetched.`,
    `Closed positions analyzed: ${a.closed_positions} (open or partial, not scored: ${extra.open_or_partial}; anomalous swaps excluded: ${extra.anomalous_excluded}).`,
    `Scoreboard over the same ${s.population} closed positions: Actual ${usd(s.actual.pnl_usd)} (n=${s.actual.n}); ` +
      `Follow the Judge ${usd(s.follow_the_judge.pnl_usd)} (n=${s.follow_the_judge.n} GOOD_ENTRY of ${s.follow_the_judge.graded} graded); ` +
      `Hold SOL ${usd(s.hold_sol.pnl_usd)} (n=${s.hold_sol.n}).`,
    `Weakest patterns (n >= ${TOP_PATTERN_MIN_N}):`,
    ...top.map(
      (t) =>
        `- ${t.label}: won ${t.wins} of ${t.n} (${pct(t.win_rate)}), total ${usd(t.total_pnl_usd)}`,
    ),
    a.proposed.length
      ? 'Proposed rules:'
      : 'No band met the rule thresholds, so no rules are proposed.',
    ...a.proposed.map(
      (p) =>
        `- ${p.rule.action} ${p.rule.id}: ${p.rule.reason}. Backtest over n=${p.backtest.n}: skips ${p.backtest.skipped}, net ${usd(p.backtest.net_effect_usd)}.`,
    ),
    a.proposed.length
      ? url
        ? `Sign the rules you want in your own wallet: ${url}`
        : 'Signing page not configured (PUBLIC_BASE_URL is unset).'
      : '',
    extra.grading.note ?? '',
    `${ATTRIBUTION}. ${DISCLAIMER} Backtests describe the past only.`,
  ].filter(Boolean);

  return {
    json: stamp({
      wallet: a.wallet,
      lookback_days: extra.lookback,
      swaps: extra.swaps,
      swaps_complete_from:
        extra.complete_from === null ? null : new Date(extra.complete_from * 1000).toISOString(),
      anomalous_excluded: extra.anomalous_excluded,
      closed_positions: a.closed_positions,
      open_or_partial_positions: extra.open_or_partial,
      grading: extra.grading,
      scoreboard: s,
      top_patterns: top,
      proposed_rules: proposed,
      accepted_rules: a.accepted,
      accepted_backtest: a.accepted_backtest,
      signing_url: url,
      labels_note: "Patterns, rules, verdicts and scores are Oasis's own, not CoinGecko fields.",
    }),
    text: lines.join('\n'),
  };
}

/** Accepted and proposed rules for a wallet. From the DB until the on-chain program exists. */
export async function getRulebookTool(deps: OasisDeps, wallet: string): Promise<ToolResult> {
  assertWallet(wallet);
  const rows = await deps.db.select().from(rules).where(eq(rules.wallet, wallet));
  const accepted = rows.filter((r) => r.status === 'ACCEPTED');
  const proposed = rows.filter((r) => r.status === 'PROPOSED');
  const acceptedRules = accepted.map((r) => ruleSchema.parse(r.rule));
  const hash = rulebookHash(acceptedRules);
  const pda = rulebookPda(new PublicKey(wallet)).toBase58();

  // Rule review (phase 9): re-run each accepted rule's backtest on the latest closed positions.
  const latest = acceptedRules.length
    ? await loadAnalyzed(deps.db, wallet, { maxPositions: REVIEW_POSITIONS })
    : [];
  const review = reviewRules(acceptedRules, latest);

  let onchain: RulebookOnChain | null = null;
  let chainNote: string;
  if (!deps.chain) {
    chainNote = 'On-chain reads are not configured on this server; showing the Oasis database.';
  } else {
    try {
      onchain = await deps.chain.readRulebook(wallet);
      chainNote = onchain
        ? `On-chain rulebook v${onchain.version} (${onchain.rule_count} ${onchain.rule_count === 1 ? 'rule' : 'rules'}) at ${pda} on Solana devnet.`
        : 'No rulebook signed on-chain yet for this wallet.';
    } catch (e) {
      chainNote = `Could not read the on-chain rulebook: ${(e as Error).message}`;
    }
  }
  // The DB rules are trusted only when they hash to what the trader signed on-chain.
  const hashMatch = onchain ? onchain.rules_hash === hash : null;
  if (hashMatch === false) {
    chainNote +=
      ' MISMATCH: the accepted rules in the Oasis database do not hash to the signed on-chain value.';
  }

  const have = new Set(rows.map((r) => (r.rule as Rule).id));
  const starters = STARTER_RULES.filter((r) => !have.has(r.id));
  const lines = [
    `Rulebook for ${wallet}: ${accepted.length} accepted, ${proposed.length} proposed.`,
    ...accepted.map(
      (r) =>
        `- ACCEPTED ${(r.rule as Rule).action} ${(r.rule as Rule).id}: ${(r.rule as Rule).reason}`,
    ),
    ...proposed.map(
      (r) =>
        `- PROPOSED ${(r.rule as Rule).action} ${(r.rule as Rule).id}: ${(r.rule as Rule).reason}`,
    ),
    ...review
      .filter((r) => r.flag_for_removal)
      .map(
        (r) =>
          `REVIEW: ${r.rule_id} now has a negative backtest on the latest ${r.n} positions (net ${usd(r.net_effect_usd)}, skipped ${r.skipped}). Consider removing it with propose_rule_change.`,
      ),
    ...(starters.length
      ? [
          `Starter rules you can adopt (standard bands, not mined from your trades): ` +
            starters.map((r) => `${r.action} ${r.id}`).join(', ') +
            '. Add one with propose_rule_change.',
        ]
      : []),
    chainNote,
    `${ATTRIBUTION}. ${DISCLAIMER}`,
  ];
  return {
    json: stamp({
      wallet,
      starters,
      source: onchain ? 'chain+database' : 'database',
      accepted: accepted.map((r) => ({ rule: r.rule, backtest: r.backtest })),
      proposed: proposed.map((r) => ({ rule: r.rule, backtest: r.backtest })),
      rules_hash: hash,
      rulebook_pda: pda,
      onchain: onchain,
      onchain_version: onchain?.version ?? null,
      hash_match: hashMatch,
      review,
      onchain_note: chainNote,
    }),
    text: lines.join('\n'),
  };
}

/** Build the signing URL for a rule change. Never signs anything. */
export async function proposeRuleChangeTool(
  deps: OasisDeps,
  input: { wallet: string; add?: string[]; remove?: string[] },
): Promise<ToolResult> {
  assertWallet(input.wallet);
  const add = [...new Set(input.add ?? [])];
  const remove = [...new Set(input.remove ?? [])];
  if (!add.length && !remove.length) {
    throw new ToolError('Give at least one rule id in add or remove.', 'invalid_input');
  }
  const rows = await deps.db.select().from(rules).where(eq(rules.wallet, input.wallet));
  const byId = new Map(rows.map((r) => [(r.rule as Rule).id, r]));
  const problems: string[] = [];
  for (const id of add) {
    const r = byId.get(id);
    if (!r && isStarterRuleId(id)) continue; // a starter rule the wallet has not adopted yet
    if (!r) problems.push(`${id} is not a known rule for this wallet (run analyze_wallet first)`);
    else if (r.status === 'ACCEPTED') problems.push(`${id} is already accepted`);
  }
  for (const id of remove) {
    if (byId.get(id)?.status !== 'ACCEPTED') problems.push(`${id} is not an accepted rule`);
  }
  if (problems.length) throw new ToolError(problems.join('; '), 'invalid_input');
  const url = signingUrl(deps.config, input.wallet, add, remove);
  return {
    json: stamp({
      wallet: input.wallet,
      add,
      remove,
      signing_url: url,
      note: 'Oasis never signs for you. Open the link and approve the change in your own wallet.',
    }),
    text:
      (url
        ? `Open this link and sign the change in your own wallet: ${url}`
        : 'Signing page not configured (PUBLIC_BASE_URL is unset).') +
      `\nAdd: ${add.join(', ') || 'none'}. Remove: ${remove.join(', ') || 'none'}. Oasis never signs for you.\n${ATTRIBUTION}. ${DISCLAIMER}`,
  };
}
