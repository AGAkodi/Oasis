/**
 * HTTP API for the web app (TODO.md phase 10). Read-only data plus one write that only records
 * what the chain already says: rules become ACCEPTED when the trader's signed on-chain rulebook
 * hash equals the hash of the new rule set. The browser never sees the CoinGecko key and the
 * server never signs for the trader.
 */
import {
  ATTRIBUTION,
  DISCLAIMER,
  isSolanaAddress,
  rulebookHash,
  ruleSchema,
  STARTER_RULES,
  type Rule,
} from '@oasis/shared';
import { PublicKey } from '@solana/web3.js';
import { eq } from 'drizzle-orm';
import { PROGRAM_ID, rulebookPda } from '../chain/client.js';
import { patterns, rules } from '../db/schema.js';
import { getTrackRecordTool } from '../mcp/track.js';
import type { OasisDeps } from '../mcp/tools.js';
import { loadAnalyzed } from '../patterns/analyze.js';
import { backtestRule, reviewRules } from '../patterns/backtest.js';
import { scoreboard } from '../patterns/scoreboard.js';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const REVIEW_POSITIONS = 50;
const TOP_PATTERN_MIN_N = 3;
const explorerAddr = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;
const ids = (s: string | null | undefined) =>
  [...new Set((s ?? '').split(',').map((x) => x.trim()))].filter(Boolean);

function assertWallet(wallet: string | null): asserts wallet is string {
  if (!wallet || !isSolanaAddress(wallet)) throw new ApiError('Invalid wallet address.', 400);
}

async function loadRules(deps: OasisDeps, wallet: string) {
  const rows = await deps.db.select().from(rules).where(eq(rules.wallet, wallet));
  return rows.map((r) => ({ row: r, rule: ruleSchema.parse(r.rule) }));
}

/** Starter rules the wallet has no row for yet: addable like proposed rules (status STARTER). */
export function startersFor(stored: { rule: Rule }[]): Rule[] {
  const have = new Set(stored.map((x) => x.rule.id));
  return STARTER_RULES.filter((r) => !have.has(r.id));
}

const candidates = (all: { rule: Rule; row: { status: string } }[]) => [
  ...all.map((x) => ({ rule: x.rule, status: x.row.status })),
  ...startersFor(all).map((rule) => ({ rule, status: 'STARTER' })),
];

/** The rule set after a change, or the problems that make the change invalid. */
export function nextRuleSet(
  all: { rule: Rule; status: string }[],
  add: string[],
  remove: string[],
): { rules: Rule[]; problems: string[] } {
  const byId = new Map(all.map((r) => [r.rule.id, r]));
  const problems: string[] = [];
  for (const id of add) {
    const r = byId.get(id);
    if (!r) problems.push(`${id} is not a known rule for this wallet`);
    else if (r.status === 'ACCEPTED') problems.push(`${id} is already accepted`);
  }
  for (const id of remove) {
    if (byId.get(id)?.status !== 'ACCEPTED') problems.push(`${id} is not an accepted rule`);
  }
  const accepted = all.filter((r) => r.status === 'ACCEPTED').map((r) => r.rule);
  const next = [
    ...accepted.filter((r) => !remove.includes(r.id)),
    ...add.map((id) => byId.get(id)?.rule).filter((r): r is Rule => !!r),
  ].sort((a, b) => a.id.localeCompare(b.id));
  return { rules: next, problems };
}

async function onchainRulebook(deps: OasisDeps, wallet: string) {
  try {
    return { onchain: (await deps.chain?.readRulebook(wallet)) ?? null, error: null };
  } catch (e) {
    return { onchain: null, error: (e as Error).message };
  }
}

/** GET /api/rules?wallet=&add=&remove= */
export async function apiRules(deps: OasisDeps, q: URLSearchParams) {
  const wallet = q.get('wallet');
  assertWallet(wallet);
  const add = ids(q.get('add'));
  const remove = ids(q.get('remove'));
  const all = await loadRules(deps, wallet);
  const view = (x: (typeof all)[number]) => ({
    rule: x.rule,
    status: x.row.status,
    backtest: x.row.backtest,
    onchain_version: x.row.onchain_version,
  });
  const accepted = all.filter((x) => x.row.status === 'ACCEPTED');
  const { onchain, error } = await onchainRulebook(deps, wallet);
  const currentHash = rulebookHash(accepted.map((x) => x.rule));
  const next = add.length || remove.length ? nextRuleSet(candidates(all), add, remove) : null;
  const latest = await loadAnalyzed(deps.db, wallet, { maxPositions: REVIEW_POSITIONS });
  const starters = startersFor(all);
  return {
    wallet,
    program_id: PROGRAM_ID.toBase58(),
    rulebook_pda: rulebookPda(new PublicKey(wallet)).toBase58(),
    accepted: accepted.map(view),
    proposed: all.filter((x) => x.row.status === 'PROPOSED').map(view),
    // Backtested on the same latest positions as the review (n is often 0 for a new wallet).
    starters: starters.map((rule) => ({ rule, backtest: backtestRule(rule, latest) })),
    rules_hash: currentHash,
    onchain,
    onchain_error: error,
    hash_match: onchain ? onchain.rules_hash === currentHash : null,
    review: reviewRules(
      accepted.map((x) => x.rule),
      latest,
    ),
    change: next
      ? {
          add,
          remove,
          problems: next.problems,
          rules: next.rules,
          rule_count: next.rules.length,
          rules_hash: rulebookHash(next.rules),
        }
      : null,
    attribution: ATTRIBUTION,
    disclaimer: DISCLAIMER,
  };
}

/**
 * POST /api/rules/accepted {wallet, add, remove}. Accepted only if the trader's on-chain rulebook
 * now holds the hash of the changed rule set: the chain is the proof, the request is not.
 */
export async function apiAccept(deps: OasisDeps, body: unknown) {
  const b = (body ?? {}) as { wallet?: unknown; add?: unknown; remove?: unknown };
  const wallet = typeof b.wallet === 'string' ? b.wallet : null;
  assertWallet(wallet);
  const list = (x: unknown) =>
    Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string'))] : [];
  const add = list(b.add);
  const remove = list(b.remove);
  if (!add.length && !remove.length) throw new ApiError('Nothing to change.', 400);
  const all = await loadRules(deps, wallet);
  const next = nextRuleSet(candidates(all), add, remove);
  if (next.problems.length) throw new ApiError(next.problems.join('; '), 400);
  if (!deps.chain) throw new ApiError('On-chain reads are not configured on this server.', 503);
  const onchain = await deps.chain.readRulebook(wallet);
  const want = rulebookHash(next.rules);
  if (!onchain) throw new ApiError('No rulebook found on-chain for this wallet yet.', 409);
  if (onchain.rules_hash !== want) {
    throw new ApiError(
      'The on-chain rulebook hash does not match this change. Wait for the transaction to confirm and try again.',
      409,
    );
  }
  const starters = startersFor(all).filter((r) => add.includes(r.id));
  const latest = starters.length
    ? await loadAnalyzed(deps.db, wallet, { maxPositions: REVIEW_POSITIONS })
    : [];
  await deps.db.transaction(async (tx) => {
    // Adopted starter rules get a normal ACCEPTED row, so check_trade applies them like any rule.
    for (const rule of starters) {
      await tx.insert(rules).values({
        id: `${wallet}:${rule.id}`,
        wallet,
        rule,
        status: 'ACCEPTED',
        backtest: backtestRule(rule, latest),
        onchain_version: onchain.version,
        created_at: Math.floor(Date.now() / 1000),
      });
    }
    for (const x of all) {
      const id = x.rule.id;
      if (add.includes(id)) {
        await tx
          .update(rules)
          .set({ status: 'ACCEPTED', onchain_version: onchain.version })
          .where(eq(rules.id, x.row.id));
      } else if (remove.includes(id)) {
        await tx
          .update(rules)
          .set({ status: 'REMOVED', onchain_version: onchain.version })
          .where(eq(rules.id, x.row.id));
      } else if (x.row.status === 'ACCEPTED') {
        await tx
          .update(rules)
          .set({ onchain_version: onchain.version })
          .where(eq(rules.id, x.row.id));
      }
    }
  });
  return {
    wallet,
    accepted: next.rules.map((r) => r.id),
    removed: remove,
    onchain_version: onchain.version,
    rules_hash: want,
  };
}

/** GET /api/record?wallet= : scoreboard, top patterns with their trades, rules, verdicts. */
export async function apiRecord(deps: OasisDeps, q: URLSearchParams) {
  const wallet = q.get('wallet');
  assertWallet(wallet);
  const analyzed = await loadAnalyzed(deps.db, wallet, { maxPositions: 200 });
  const pats = await deps.db.select().from(patterns).where(eq(patterns.wallet, wallet));
  const top = pats
    .filter((p) => p.n >= TOP_PATTERN_MIN_N)
    .sort((a, b) => (a.win_rate ?? 1) - (b.win_rate ?? 1) || b.n - a.n)
    .slice(0, 5)
    .map((p) => ({
      feature: p.feature,
      band: p.band,
      n: p.n,
      wins: p.wins,
      losses: p.losses,
      win_rate: p.win_rate,
      total_pnl_usd: p.total_pnl_usd,
      trades: analyzed
        .filter((a) => a.bands[p.feature as keyof typeof a.bands] === p.band)
        .map((a) => ({
          token: a.token,
          entry_ts: a.entry_ts,
          exit_ts: a.exit_ts,
          size_usd: a.size_usd,
          realized_pnl_usd: a.realized_pnl_usd,
          verdict: a.verdict,
        })),
    }));
  const all = await loadRules(deps, wallet);
  const pda = rulebookPda(new PublicKey(wallet)).toBase58();
  const { onchain } = await onchainRulebook(deps, wallet);
  const track = await getTrackRecordTool(deps, { wallet });
  return {
    wallet,
    positions: analyzed.length,
    scoreboard: scoreboard(analyzed),
    top_patterns: top,
    rules: {
      accepted: all
        .filter((x) => x.row.status === 'ACCEPTED')
        .map((x) => ({ rule: x.rule, onchain_version: x.row.onchain_version })),
      rulebook_pda: pda,
      rulebook_url: explorerAddr(pda),
      onchain,
    },
    track_record: track.json,
    attribution: ATTRIBUTION,
    disclaimer: DISCLAIMER,
  };
}
