/**
 * check_trade: a pre-trade check (TODO.md phase 8). Order of work:
 *   1. the trader's accepted rules, trusted only when they hash to the rulebook signed on-chain;
 *   2. live features for the token's top pool, stored as evidence under a check id;
 *   3. rules in code: a BLOCK rule decides alone and no model is called;
 *   4. otherwise Bull, Bear and Judge with the grounding validator;
 *   5. the verdict record and evidence are hashed and committed on devnet before the outcome is known;
 *   6. the verdict is stored with its transaction. A failed commit is reported, never hidden.
 */
import { randomUUID } from 'node:crypto';
import {
  ATTRIBUTION,
  DISCLAIMER,
  evaluateRules,
  isSolanaAddress,
  rulebookHash,
  ruleSchema,
  sha256Canonical,
  type FeatureValues,
  type Rule,
} from '@oasis/shared';
import { and, eq } from 'drizzle-orm';
import { definitionEvidence, runDebate, type DebateResult } from '../agents/debate.js';
import { bandsOf, debatePayload, similarEvidenceRows, type Features } from '../agents/grade.js';
import { PROMPT_VERSION_TAG } from '../agents/prompts.js';
import { findSimilar, type BandedPosition } from '../agents/similar.js';
import type { EvidenceItem } from '../agents/validate.js';
import type { RulebookOnChain } from '../chain/client.js';
import {
  getHoldersChart,
  getPoolOhlcv,
  getTokenInfo,
  getTokenPools,
  getTokenPrices,
} from '../coingecko/endpoints.js';
import { evidence, positions, rules, snapshots, verdicts } from '../db/schema.js';
import {
  closedCandles,
  closedHolderPoints,
  computeEntryFeatures,
  type CurrentSnapshot,
} from '../features/entry.js';
import { CURRENT_ONLY_MAX_AGE_HOURS, type StoredFeature } from '../features/snapshot.js';
import { silentLogger } from '../log.js';
import { ToolError, type OasisDeps, type ToolResult } from './tools.js';

export const DEFAULT_HORIZON_HOURS = 24;
const HOURLY_LOOKBACK = 48;
const SEVERITY = { PROCEED: 0, CAUTION: 1, BLOCK: 2 } as const;
type Decision = keyof typeof SEVERITY;

export interface CheckInput {
  wallet: string;
  token_mint: string;
  side: 'BUY' | 'SELL';
  size_usd: number;
  horizon_hours?: number;
}

export interface CommitRequest {
  wallet: string;
  token_mint: string;
  side: 'BUY' | 'SELL';
  decision: Decision;
  confidence_bps: number;
  rulebook_version: number;
  evidence_hash: string;
  entry_price_usd: number | null;
  horizon_secs: number;
}

const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const stamp = <T extends object>(json: T) => ({
  ...json,
  attribution: ATTRIBUTION,
  disclaimer: DISCLAIMER,
});
const fmt = (v: unknown) =>
  typeof v === 'number' ? (Math.abs(v) >= 100 ? v.toFixed(0) : v.toPrecision(3)) : String(v);

/** Step 1: accepted rules, applied only when they match the signed on-chain hash. */
async function signedRules(deps: OasisDeps, wallet: string) {
  const rows = await deps.db
    .select()
    .from(rules)
    .where(and(eq(rules.wallet, wallet), eq(rules.status, 'ACCEPTED')));
  const accepted: Rule[] = rows.map((r) => ruleSchema.parse(r.rule));
  const hash = rulebookHash(accepted);
  let onchain: RulebookOnChain | null = null;
  let status: 'verified' | 'no_signed_rulebook' | 'mismatch' | 'chain_unavailable';
  let note: string;
  if (!deps.chain) {
    status = 'chain_unavailable';
    note = 'On-chain reads are not configured; no rules applied.';
  } else {
    try {
      const chain = deps.chain;
      onchain = await chain.readRulebook(wallet).catch(async (e: unknown) => {
        // One retry for a dropped RPC connection.
        if (!/fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(errMsg(e))) throw e;
        await new Promise((r) => setTimeout(r, 2000));
        return chain.readRulebook(wallet);
      });
      if (!onchain) {
        status = 'no_signed_rulebook';
        note = 'No rulebook signed on-chain for this wallet; no rules applied.';
      } else if (onchain.rules_hash !== hash) {
        status = 'mismatch';
        note =
          'The accepted rules in the Oasis database do not hash to the signed on-chain rulebook; no rules applied.';
      } else {
        status = 'verified';
        note = `Signed rulebook v${onchain.version} (${accepted.length} ${accepted.length === 1 ? 'rule' : 'rules'}) verified by hash.`;
      }
    } catch (e) {
      status = 'chain_unavailable';
      note = `Could not read the on-chain rulebook (${errMsg(e)}); no rules applied.`;
    }
  }
  return {
    applied: status === 'verified' ? accepted : [],
    status,
    note,
    hash,
    version: onchain?.version ?? 0,
  };
}

/** Step 2: live features for the token's top pool. Failures leave features null with a reason. */
async function liveFeatures(deps: OasisDeps, input: CheckInput, checkId: string, now: number) {
  const { cg } = deps;
  const errors: string[] = [];
  const pools = await getTokenPools(cg, input.token_mint);
  const top = pools[0];
  if (!top) {
    throw new ToolError(
      `CoinGecko lists no Solana pool for token ${input.token_mint}, so there is nothing to check against.`,
      'invalid_input',
    );
  }
  const poolAddress = top.attributes.address;
  const created = top.attributes.pool_created_at;
  // Live reads describe the market at the check time.
  const retrieved = () => now;

  const [ohlcv, holders, info, prices] = await Promise.all([
    getPoolOhlcv(cg, poolAddress, 'hour', 1, now, HOURLY_LOOKBACK, input.token_mint).catch(
      (e: unknown) => (errors.push(`ohlcv: ${errMsg(e)}`), null),
    ),
    getHoldersChart(cg, input.token_mint, '30').catch(
      (e: unknown) => (errors.push(`holders_chart: ${errMsg(e)}`), null),
    ),
    getTokenInfo(cg, input.token_mint).catch(
      (e: unknown) => (errors.push(`info: ${errMsg(e)}`), null),
    ),
    getTokenPrices(cg, [input.token_mint]).catch(
      (e: unknown) => (errors.push(`token_price: ${errMsg(e)}`), null),
    ),
  ]);
  const n = (s: string | null | undefined) => (s == null ? null : Number(s));
  const price = prices?.[input.token_mint]?.price_usd ?? null;
  const current: CurrentSnapshot = {
    retrieved_at: retrieved(),
    liquidity_usd: n(top.attributes.reserve_in_usd),
    gt_score: info?.gt_score ?? null,
    top10_pct: n(info?.holders?.distribution_percentage?.top_10),
    mint_authority: info?.mint_authority ?? null,
    freeze_authority: info?.freeze_authority ?? null,
  };
  const built = computeEntryFeatures({
    position: {
      id: checkId,
      token: input.token_mint,
      pool_address: poolAddress,
      entry_ts: now,
      size_usd: input.size_usd,
      entry_price_usd: price,
    },
    pool: {
      created_at: created ? Math.floor(Date.parse(created) / 1000) : null,
      retrieved_at: retrieved(),
    },
    candles: ohlcv
      ? {
          list: closedCandles(ohlcv.candles, ohlcv.intervalSeconds, now),
          intervalSeconds: ohlcv.intervalSeconds,
          retrieved_at: retrieved(),
        }
      : null,
    holders: holders
      ? { points: closedHolderPoints(holders, now), days: '30', retrieved_at: retrieved() }
      : null,
    current,
    now,
    currentOnlyMaxAgeHours: CURRENT_ONLY_MAX_AGE_HOURS,
  });
  // The size is the trader's input and the price is a live read, not a past wallet trade.
  for (const d of built.evidence) {
    if (d.key === 'size_usd') {
      d.source = 'oasis';
      d.endpoint = 'check_trade input';
      d.note = 'trade size given by the trader';
    } else if (d.key === 'entry_price_usd') {
      d.endpoint = '/onchain/simple/networks/solana/token_price/{addresses}';
      d.note = 'live price at the check';
    }
  }
  return { built, pool: { address: poolAddress, name: top.attributes.name }, price, errors };
}

export async function checkTradeTool(deps: OasisDeps, input: CheckInput): Promise<ToolResult> {
  const log = deps.log ?? silentLogger;
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  if (!isSolanaAddress(input.wallet)) {
    throw new ToolError(`"${input.wallet}" is not a valid Solana address.`, 'invalid_address');
  }
  if (!isSolanaAddress(input.token_mint)) {
    throw new ToolError(
      `"${input.token_mint}" is not a valid token mint address.`,
      'invalid_address',
    );
  }
  if (!(input.size_usd > 0)) throw new ToolError('size_usd must be above 0.', 'invalid_input');
  const horizon = input.horizon_hours ?? DEFAULT_HORIZON_HOURS;
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 168) {
    throw new ToolError('horizon_hours must be a whole number from 1 to 168.', 'invalid_input');
  }
  const checkId = `check:${randomUUID()}`;

  const rulebook = await signedRules(deps, input.wallet);
  const live = await liveFeatures(deps, input, checkId, now);

  // Store evidence (ids e{n}) and map features to evidence ids.
  const evRowsIn = live.built.evidence.map((d) => ({
    check_id: checkId,
    source: d.source,
    endpoint: d.endpoint,
    asset: d.asset,
    field: d.field,
    value: d.value,
    point_in_time: d.point_in_time,
    note: d.note ?? null,
    as_of: d.as_of,
    retrieved_at: d.retrieved_at,
  }));
  const inserted = evRowsIn.length
    ? await deps.db.insert(evidence).values(evRowsIn).returning({ id: evidence.id })
    : [];
  const keyToId = new Map<string, string>();
  live.built.evidence.forEach((d, i) => {
    const row = inserted[i];
    if (row) keyToId.set(d.key, `e${row.id}`);
  });
  const features: Features = Object.fromEntries(
    Object.entries(live.built.features).map(([k, f]) => [
      k,
      {
        value: f.value,
        band: f.band,
        evidence_id: f.evidence_key ? (keyToId.get(f.evidence_key) ?? null) : null,
        ...(f.missing_reason ? { missing_reason: f.missing_reason } : {}),
      } satisfies StoredFeature,
    ]),
  );

  // Step 3: rules in code, before any model call.
  const values: FeatureValues = Object.fromEntries(
    Object.entries(features).map(([k, f]) => [k, typeof f.value === 'number' ? f.value : null]),
  );
  const ruleEval = evaluateRules(rulebook.applied, values);
  let decision: Decision = ruleEval.decision ?? 'PROCEED';
  let confidence = ruleEval.decision === 'BLOCK' ? 1 : 0;
  let debate: DebateResult | null = null;
  let agentsNote: string | null = null;

  // Similar past positions of this wallet (closed before now).
  const others = await deps.db
    .select({ p: positions, s: snapshots })
    .from(positions)
    .innerJoin(snapshots, and(eq(snapshots.position_id, positions.id), eq(snapshots.kind, 'ENTRY')))
    .where(and(eq(positions.wallet, input.wallet), eq(positions.status, 'CLOSED')));
  const target: BandedPosition = {
    id: checkId,
    token: input.token_mint,
    entry_ts: now,
    exit_ts: null,
    realized_pnl_usd: null,
    size_usd: input.size_usd,
    bands: bandsOf(features),
  };
  const similar = findSimilar(
    target,
    others.map((o) => ({
      id: o.p.id,
      token: o.p.token,
      entry_ts: o.p.entry_ts,
      exit_ts: o.p.exit_ts,
      realized_pnl_usd: o.p.realized_pnl_usd,
      size_usd: o.p.size_usd,
      bands: bandsOf(o.s.features as Features),
    })),
  );

  if (ruleEval.decision === 'BLOCK') {
    agentsNote = 'A signed BLOCK rule fired, so no model was called.';
  } else if (!deps.llm) {
    agentsNote = 'No LLM is configured on this server; agents did not run.';
  } else {
    const simRows = similarEvidenceRows(checkId, now, similar, now).map(
      ({ key, position_id: _p, ...r }) => ({ key, row: { ...r, check_id: checkId } }),
    );
    const simIns = simRows.length
      ? await deps.db
          .insert(evidence)
          .values(simRows.map((s) => s.row))
          .returning({ id: evidence.id })
      : [];
    const simIds = new Map(simRows.map((s, i) => [s.key, `e${simIns[i]?.id}`]));
    const evRows = await deps.db.select().from(evidence).where(eq(evidence.check_id, checkId));
    const items: EvidenceItem[] = [
      ...evRows.map((r) => ({
        id: `e${r.id}`,
        field: r.field,
        value: r.value as number | string | null,
        as_of: r.as_of,
      })),
      ...definitionEvidence(),
    ];
    const payload = debatePayload({
      position: {
        token: input.token_mint,
        side: input.side,
        size_usd_evidence_id: keyToId.get('size_usd') ?? null,
        horizon_hours: horizon,
        note: 'A trade being considered now. Data is live as of the check.',
        ...(ruleEval.fired.length
          ? { fired_caution_rules: ruleEval.fired.map((r) => r.rule_id) }
          : {}),
      },
      features,
      evRows,
      similar,
      simIds,
    });
    try {
      debate = await runDebate(deps.llm.llm, deps.llm.models, {
        mode: 'check',
        payload,
        evidence: new Map(items.map((i) => [i.id, i])),
      });
      const judged = debate.judge.output.verdict as Decision;
      if (SEVERITY[judged] > SEVERITY[decision]) decision = judged;
      confidence = debate.judge.output.confidence;
    } catch (e) {
      const why = /daily token limit/.test(errMsg(e))
        ? 'the Groq free-tier daily token limit is used up'
        : errMsg(e).slice(0, 200);
      agentsNote = `Agents could not run (${why}); the decision is CAUTION by default.`;
      log.warn('check_trade agents failed', { error: errMsg(e) });
    }
  }
  if (!debate && ruleEval.decision !== 'BLOCK' && SEVERITY[decision] < SEVERITY.CAUTION) {
    // Without agents there is no basis to say PROCEED.
    decision = 'CAUTION';
    confidence = 0;
  }

  // Step 5: verdict record and evidence hash, committed before the outcome is known.
  const allEvidence = await deps.db.select().from(evidence).where(eq(evidence.check_id, checkId));
  const agentPack = (g: DebateResult['bull'] | DebateResult['judge']) => ({
    ...g.output,
    partially_grounded: g.partially_grounded,
  });
  const record = {
    check_id: checkId,
    wallet: input.wallet,
    token_mint: input.token_mint,
    side: input.side,
    size_usd: input.size_usd,
    horizon_hours: horizon,
    cost_assumption_pct: deps.config.SETTLE_COST_PCT,
    created_at: now,
    pool: live.pool,
    entry_price_usd: live.price,
    decision,
    confidence,
    rules: {
      status: rulebook.status,
      rulebook_version: rulebook.version,
      rules_hash: rulebook.hash,
      results: ruleEval.results,
    },
    agents: debate
      ? {
          bull: agentPack(debate.bull),
          bear: agentPack(debate.bear),
          judge: agentPack(debate.judge),
          models: debate.models,
        }
      : { note: agentsNote },
    prompt_version: PROMPT_VERSION_TAG,
  };
  const evidenceHash = sha256Canonical({
    record,
    evidence: allEvidence
      .map((r) => ({
        id: `e${r.id}`,
        source: r.source,
        endpoint: r.endpoint,
        asset: r.asset,
        field: r.field,
        value: r.value,
        as_of: r.as_of,
        retrieved_at: r.retrieved_at,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });

  let committed = false;
  let commitError: string | null = null;
  let seq: number | null = null;
  let tx: string | null = null;
  if (!deps.commit) {
    commitError = 'On-chain commits are not configured on this server (no program or agent key).';
  } else {
    try {
      const res = await deps.commit({
        wallet: input.wallet,
        token_mint: input.token_mint,
        side: input.side,
        decision,
        confidence_bps: Math.round(confidence * 10_000),
        rulebook_version: rulebook.version,
        evidence_hash: evidenceHash,
        entry_price_usd: live.price,
        horizon_secs: horizon * 3600,
      });
      committed = true;
      seq = res.seq;
      tx = res.signature;
    } catch (e) {
      commitError = errMsg(e);
      log.warn('check_trade commit failed', { error: commitError });
    }
  }

  // Step 6: store committed verdicts only (seq is unique per wallet and exists only on-chain).
  if (committed && seq !== null) {
    await deps.db.insert(verdicts).values({
      wallet: input.wallet,
      seq,
      check_id: checkId,
      record,
      token: input.token_mint,
      side: input.side,
      size_usd: input.size_usd,
      decision,
      confidence,
      rulebook_version: rulebook.version,
      evidence_hash: evidenceHash,
      entry_price_usd: live.price,
      horizon_hours: horizon,
      cost_assumption_pct: deps.config.SETTLE_COST_PCT,
      committed_tx: tx,
      committed_at: now,
      created_at: now,
    });
  }

  const fired = ruleEval.fired.map((r) => {
    const rule = rulebook.applied.find((x) => x.id === r.rule_id);
    return {
      rule_id: r.rule_id,
      action: r.action,
      feature: rule?.feature ?? null,
      value: r.value,
      message: r.message,
      reason: rule?.reason ?? null,
    };
  });
  const evidenceOut = allEvidence.map((r) => ({
    id: `e${r.id}`,
    field: r.field,
    value: r.value,
    source: r.source === 'coingecko' ? 'CoinGecko' : 'Oasis',
    ...(r.point_in_time ? {} : { point_in_time: false }),
  }));
  const summary = (name: string, g: DebateResult['bull'] | DebateResult['judge']) =>
    `${name}: ${g.output.stance}${g.output.claims.length ? ` [${g.output.claims.map((c) => c.evidence_ids.join(',')).join('; ')}]` : ''}`;

  const lines = [
    `check_trade ${input.side} $${input.size_usd} of ${input.token_mint} (pool ${live.pool.name}): ${decision}, confidence ${Math.round(confidence * 100)}%.`,
    `Rules: ${rulebook.note}${fired.length ? ` Fired: ${fired.map((f) => `${f.action} ${f.rule_id} (${f.feature} = ${fmt(f.value)})`).join(', ')}.` : ' None fired.'}`,
    ...(debate
      ? [
          summary('Bull', debate.bull),
          summary('Bear', debate.bear),
          `Judge: ${debate.judge.output.verdict}: ${debate.judge.output.reason}`,
        ]
      : [`Agents: ${agentsNote}`]),
    `Similar past positions (n=${similar.length}): ${similar.length ? `${similar.filter((s) => (s.realized_pnl_usd ?? 0) <= 0).length} lost` : 'none share 3+ bands'}.`,
    committed
      ? `Committed on Solana devnet as verdict #${seq}: ${explorerTx(tx ?? '')}. Settles after ${horizon} h.`
      : `NOT committed on-chain: ${commitError}`,
    ...(live.errors.length ? [`Missing data: ${live.errors.join('; ')}`] : []),
    `${ATTRIBUTION}. ${DISCLAIMER}`,
  ];

  return {
    json: stamp({
      check_id: checkId,
      wallet: input.wallet,
      token_mint: input.token_mint,
      side: input.side,
      size_usd: input.size_usd,
      horizon_hours: horizon,
      pool: live.pool,
      entry_price_usd: live.price,
      decision,
      confidence,
      decision_note:
        'PROCEED, CAUTION and BLOCK are Oasis verdicts from your signed rules and its agents, not financial advice.',
      rules: {
        status: rulebook.status,
        note: rulebook.note,
        rulebook_version: rulebook.version,
        rules_hash: rulebook.hash,
        applied: rulebook.applied.length,
        fired,
      },
      agents: debate
        ? {
            bull: agentPack(debate.bull),
            bear: agentPack(debate.bear),
            judge: agentPack(debate.judge),
            partially_grounded: debate.partially_grounded,
          }
        : { note: agentsNote },
      features: Object.fromEntries(
        Object.entries(features).map(([k, f]) => [
          k,
          {
            value: f.value,
            band: f.band,
            evidence_id: f.evidence_id,
            missing_reason: f.missing_reason ?? null,
          },
        ]),
      ),
      evidence: evidenceOut,
      similar_positions: {
        n: similar.length,
        positions: similar.map((s) => ({
          token: s.token,
          realized_pnl_usd: s.realized_pnl_usd,
          shared_bands: s.shared_bands,
        })),
      },
      evidence_hash: evidenceHash,
      prompt_version: PROMPT_VERSION_TAG,
      committed,
      verdict_seq: seq,
      committed_tx: tx,
      explorer_url: tx ? explorerTx(tx) : null,
      commit_error: commitError,
      missing_data: live.errors,
    }),
    text: lines.join('\n'),
  };
}
