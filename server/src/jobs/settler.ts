/**
 * Settler (TODO.md phase 9). Finds committed verdicts past their horizon that are not settled,
 * reads the token's current CoinGecko price (app-attested, not an oracle), labels the verdict
 * RIGHT, WRONG or NEUTRAL by the result rule below, settles it on devnet and stores the outcome.
 * The labels are Oasis's own judgement of its own verdicts.
 */
import { and, isNotNull, isNull } from 'drizzle-orm';
import { eq } from 'drizzle-orm';
import type { CoinGeckoClient } from '../coingecko/client.js';
import { getTokenPrices } from '../coingecko/endpoints.js';
import type { Db } from '../db/index.js';
import { verdicts } from '../db/schema.js';
import { silentLogger, type Logger } from '../log.js';

export type SettleResult = 'RIGHT' | 'WRONG' | 'NEUTRAL';
export const RESULT_CODE = { RIGHT: 1, WRONG: 2, NEUTRAL: 3 } as const;

/**
 * Result rule. For a BUY check the trade's net return is the token's return minus the cost
 * assumption; for a SELL check it is the return avoided (minus the token's return) minus the cost.
 * PROCEED is right when that net is above 0; CAUTION and BLOCK are right when it is 0 or below.
 */
export function settlementResult(
  side: 'BUY' | 'SELL',
  decision: 'PROCEED' | 'CAUTION' | 'BLOCK',
  returnPct: number,
  costPct: number,
): { result: 'RIGHT' | 'WRONG'; net_pct: number } {
  const net = (side === 'BUY' ? returnPct : -returnPct) - costPct;
  const tradeWouldPay = net > 0;
  const right = decision === 'PROCEED' ? tradeWouldPay : !tradeWouldPay;
  return { result: right ? 'RIGHT' : 'WRONG', net_pct: net };
}

export interface SettleDeps {
  db: Db;
  cg: CoinGeckoClient;
  /** Settle on-chain; returns the transaction signature. */
  settle: (
    wallet: string,
    seq: number,
    outcomePriceUsd: number | null,
    result: number,
  ) => Promise<{ signature: string }>;
  defaultCostPct: number;
  graceHours: number;
  now?: () => number;
  log?: Logger;
}

export interface SettleReport {
  wallet: string;
  seq: number;
  status: 'settled' | 'waiting_for_price' | 'failed';
  result?: SettleResult;
  return_pct?: number | null;
  settled_tx?: string;
  error?: string;
}

export async function settleDue(deps: SettleDeps): Promise<SettleReport[]> {
  const log = deps.log ?? silentLogger;
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  const open = await deps.db
    .select()
    .from(verdicts)
    .where(and(isNull(verdicts.settled_tx), isNotNull(verdicts.committed_tx)));
  const due = open.filter((v) => (v.committed_at ?? v.created_at) + v.horizon_hours * 3600 <= now);
  if (!due.length) return [];

  let prices: Record<string, { price_usd: number | null }> = {};
  try {
    prices = await getTokenPrices(deps.cg, [...new Set(due.map((v) => v.token))]);
  } catch (e) {
    log.warn('settler: price read failed', { error: (e as Error).message });
  }

  const reports: SettleReport[] = [];
  for (const v of due) {
    const dueAt = (v.committed_at ?? v.created_at) + v.horizon_hours * 3600;
    const outcome = prices[v.token]?.price_usd ?? null;
    const cost = v.cost_assumption_pct ?? deps.defaultCostPct;
    let result: SettleResult;
    let returnPct: number | null = null;
    if (v.entry_price_usd === null || v.entry_price_usd <= 0) {
      result = 'NEUTRAL'; // no entry price was known at commit: nothing to judge against
    } else if (outcome === null) {
      if (now - dueAt < deps.graceHours * 3600) {
        reports.push({ wallet: v.wallet, seq: v.seq, status: 'waiting_for_price' });
        continue;
      }
      result = 'NEUTRAL';
    } else {
      returnPct = (outcome / v.entry_price_usd - 1) * 100;
      result = settlementResult(v.side, v.decision, returnPct, cost).result;
    }
    try {
      const { signature } = await deps.settle(v.wallet, v.seq, outcome, RESULT_CODE[result]);
      await deps.db
        .update(verdicts)
        .set({
          settled_tx: signature,
          settled_at: now,
          outcome_price_usd: outcome,
          return_pct: returnPct,
          result,
          cost_assumption_pct: cost,
        })
        .where(eq(verdicts.id, v.id));
      reports.push({
        wallet: v.wallet,
        seq: v.seq,
        status: 'settled',
        result,
        return_pct: returnPct,
        settled_tx: signature,
      });
      log.info('settled verdict', { seq: v.seq, result });
    } catch (e) {
      reports.push({ wallet: v.wallet, seq: v.seq, status: 'failed', error: (e as Error).message });
      log.warn('settle failed', { seq: v.seq, error: (e as Error).message });
    }
  }
  return reports;
}

/** Run settleDue now and then every `minutes`. Returns a stop function. */
export function startSettler(deps: SettleDeps, minutes: number): () => void {
  const log = deps.log ?? silentLogger;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await settleDue(deps);
      if (r.length) log.info('settler tick', { reports: r.length });
    } catch (e) {
      log.warn('settler tick failed', { error: (e as Error).message });
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), minutes * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
