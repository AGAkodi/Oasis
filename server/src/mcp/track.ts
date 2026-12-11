/**
 * get_track_record (TODO.md phase 9): Oasis's own verdicts and how they settled. RIGHT / WRONG /
 * NEUTRAL are Oasis's labels of its own verdicts under the stated result rule, with sample sizes.
 */
import { ATTRIBUTION, DISCLAIMER, isSolanaAddress } from '@oasis/shared';
import { eq } from 'drizzle-orm';
import { getSolPriceRange } from '../coingecko/endpoints.js';
import { verdicts } from '../db/schema.js';
import { ToolError, type OasisDeps, type ToolResult } from './tools.js';

type Row = typeof verdicts.$inferSelect;
type Decider = 'rules' | 'judge' | 'default';

const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

/** Who made the decision, from the hashed record: a fired BLOCK rule, the Judge, or the fallback. */
export function decidedBy(v: Row): Decider {
  const rec = (v.record ?? {}) as {
    agents?: { judge?: unknown };
    rules?: { results?: { status: string; action: string }[] };
  };
  if (rec.rules?.results?.some((r) => r.status === 'FIRED' && r.action === 'BLOCK')) return 'rules';
  if (rec.agents?.judge) return 'judge';
  return 'default';
}

export function hitRate(rows: Row[]) {
  const right = rows.filter((r) => r.result === 'RIGHT').length;
  const wrong = rows.filter((r) => r.result === 'WRONG').length;
  const neutral = rows.filter((r) => r.result === 'NEUTRAL').length;
  const n = right + wrong;
  return { n, right, wrong, neutral, hit_rate: n ? right / n : null };
}

/** Return of a trade that follows the verdict: the trade's net return if PROCEED, else 0 (skipped). */
export function followReturnPct(v: Row): number | null {
  if (v.return_pct === null) return null;
  if (v.decision !== 'PROCEED') return 0;
  const net = (v.side === 'BUY' ? v.return_pct : -v.return_pct) - (v.cost_assumption_pct ?? 0);
  return net;
}

/** Sequence numbers below the on-chain counter that the DB has no verdict for. */
export function seqGaps(seqs: number[], nextSeq: number | null): number[] {
  const have = new Set(seqs);
  const top = Math.max(nextSeq ?? 0, seqs.length ? Math.max(...seqs) + 1 : 0);
  const gaps: number[] = [];
  for (let i = 0; i < top; i++) if (!have.has(i)) gaps.push(i);
  return gaps;
}

const nearest = (points: { ts: number; price_usd: number }[], t: number) => {
  let best: { ts: number; price_usd: number } | null = null;
  for (const p of points) if (!best || Math.abs(p.ts - t) < Math.abs(best.ts - t)) best = p;
  return best && Math.abs(best.ts - t) <= 3600 ? best.price_usd : null;
};

export async function getTrackRecordTool(
  deps: OasisDeps,
  input: { wallet?: string },
): Promise<ToolResult> {
  if (input.wallet !== undefined && !isSolanaAddress(input.wallet)) {
    throw new ToolError(`"${input.wallet}" is not a valid Solana address.`, 'invalid_address');
  }
  const rows = (
    input.wallet
      ? await deps.db.select().from(verdicts).where(eq(verdicts.wallet, input.wallet))
      : await deps.db.select().from(verdicts)
  ).sort((a, b) => a.wallet.localeCompare(b.wallet) || a.seq - b.seq);
  const settled = rows.filter((r) => r.settled_tx !== null);

  // Hold SOL over the same windows (commit to settlement), CoinGecko SOL price.
  const solErrors: string[] = [];
  const holdSol = new Map<number, number | null>();
  for (const v of settled) {
    const from = v.committed_at ?? v.created_at;
    const to = v.settled_at ?? from + v.horizon_hours * 3600;
    try {
      const pts = await getSolPriceRange(deps.cg, from - 3600, to + 3600);
      const a = nearest(pts, from);
      const b = nearest(pts, to);
      holdSol.set(v.id, a && b ? (b / a - 1) * 100 : null);
    } catch (e) {
      holdSol.set(v.id, null);
      solErrors.push(`#${v.seq}: ${(e as Error).message}`);
    }
  }

  const byDecider = Object.fromEntries(
    (['rules', 'judge', 'default'] as const).map((d) => [
      d,
      hitRate(settled.filter((v) => decidedBy(v) === d)),
    ]),
  );
  const follow = settled.map((v) => ({
    v,
    follow: followReturnPct(v),
    sol: holdSol.get(v.id) ?? null,
  }));
  const comparable = follow.filter((f) => f.follow !== null && f.sol !== null);
  const usd = (pct: number, size: number) => (size * pct) / 100;
  const followUsd = comparable.reduce((s, f) => s + usd(f.follow as number, f.v.size_usd), 0);
  const solUsd = comparable.reduce((s, f) => s + usd(f.sol as number, f.v.size_usd), 0);

  const wallets = [...new Set(rows.map((r) => r.wallet))];
  const gaps: Record<string, number[]> = {};
  for (const w of wallets) {
    // Without a chain read, gaps are judged from the stored sequence numbers alone.
    const next = await Promise.resolve(deps.chain?.nextSeq?.(w))
      .then((n) => n ?? null)
      .catch(() => null);
    const g = seqGaps(
      rows.filter((r) => r.wallet === w).map((r) => r.seq),
      next,
    );
    if (g.length) gaps[w] = g;
  }

  const overall = hitRate(settled);
  const pct = (x: number | null) => (x === null ? 'n/a' : `${Math.round(x * 100)}%`);
  const money = (x: number) => `${x < 0 ? '-' : ''}$${Math.abs(x).toFixed(2)}`;
  const lines = [
    `Track record${input.wallet ? ` for ${input.wallet}` : ''}: ${rows.length} committed, ${settled.length} settled, ${rows.length - settled.length} open.`,
    `Hit rate: ${pct(overall.hit_rate)} (n=${overall.n}; ${overall.right} right, ${overall.wrong} wrong, ${overall.neutral} neutral not counted).`,
    `By decider: rules ${pct(byDecider.rules?.hit_rate ?? null)} (n=${byDecider.rules?.n ?? 0}), Judge ${pct(byDecider.judge?.hit_rate ?? null)} (n=${byDecider.judge?.n ?? 0}), fallback without agents ${pct(byDecider.default?.hit_rate ?? null)} (n=${byDecider.default?.n ?? 0}).`,
    `Following the verdicts: ${money(followUsd)} vs holding SOL: ${money(solUsd)} over the same windows (n=${comparable.length}).`,
    ...settled.map(
      (v) =>
        `#${v.seq} ${v.side} ${v.token.slice(0, 6)}… ${v.decision} -> ${v.result} (return ${v.return_pct === null ? 'n/a' : `${v.return_pct.toFixed(2)}%`}, cost ${v.cost_assumption_pct ?? '?'}%) settle: ${v.settled_tx ? explorerTx(v.settled_tx) : 'n/a'}`,
    ),
    Object.keys(gaps).length
      ? `Sequence gaps (on-chain verdicts with no stored record): ${Object.entries(gaps)
          .map(([w, g]) => `${w}: ${g.join(', ')}`)
          .join('; ')}`
      : 'No sequence gaps.',
    "RIGHT / WRONG are Oasis's own labels under its result rule (1% cost by default); settlement prices are app-attested CoinGecko reads, not an oracle.",
    `${ATTRIBUTION}. ${DISCLAIMER}`,
  ];

  return {
    json: {
      wallet: input.wallet ?? null,
      committed: rows.length,
      settled: settled.length,
      open: rows.length - settled.length,
      hit_rate: overall,
      by_decider: byDecider,
      vs_hold_sol: {
        n: comparable.length,
        follow_verdicts_usd: followUsd,
        hold_sol_usd: solUsd,
        note: 'Follow = the trade at the checked size if PROCEED, net of the cost assumption; nothing if CAUTION or BLOCK. Hold SOL = the same size in SOL over the same window.',
        errors: solErrors,
      },
      result_rule:
        'BUY: PROCEED is right if the return minus the cost assumption is above 0; CAUTION and BLOCK are right if it is 0 or below. SELL mirrors this. NEUTRAL when no price was available.',
      verdicts: rows.map((v) => ({
        wallet: v.wallet,
        seq: v.seq,
        token: v.token,
        side: v.side,
        size_usd: v.size_usd,
        decision: v.decision,
        decided_by: decidedBy(v),
        confidence: v.confidence,
        horizon_hours: v.horizon_hours,
        entry_price_usd: v.entry_price_usd,
        outcome_price_usd: v.outcome_price_usd,
        return_pct: v.return_pct,
        cost_assumption_pct: v.cost_assumption_pct,
        result: v.result,
        hold_sol_return_pct: holdSol.get(v.id) ?? null,
        evidence_hash: v.evidence_hash,
        committed_tx: v.committed_tx,
        settled_tx: v.settled_tx,
        committed_url: v.committed_tx ? explorerTx(v.committed_tx) : null,
        settled_url: v.settled_tx ? explorerTx(v.settled_tx) : null,
      })),
      seq_gaps: gaps,
      attribution: ATTRIBUTION,
      disclaimer: DISCLAIMER,
    },
    text: lines.join('\n'),
  };
}
