import type { Candle, PricePoint } from '../coingecko/endpoints.js';

/**
 * Outcome metrics for SCORING ONLY. These use data after the entry and are stored in the
 * `outcomes` table, never in `evidence`, so they cannot reach the agents. Pure functions.
 */
export interface OutcomeInputs {
  entry_ts: number;
  exit_ts: number;
  entry_price_usd: number | null;
  exit_price_usd: number | null;
  candles: { list: Candle[]; intervalSeconds: number } | null;
  sol: PricePoint[];
}

export interface Outcome {
  return_at_exit_pct: number | null;
  max_adverse_pct: number | null;
  max_favourable_pct: number | null;
  sol_return_pct: number | null;
  candles_used: number;
  candle_interval_s: number | null;
}

function priceAtOrBefore(points: PricePoint[], t: number): number | null {
  let best: PricePoint | null = null;
  for (const p of points) if (p.ts <= t && (!best || p.ts > best.ts)) best = p;
  return best?.price_usd ?? null;
}

export function computeOutcome(inp: OutcomeInputs): Outcome {
  const e = inp.entry_price_usd;
  const ret = e && inp.exit_price_usd !== null && e > 0 ? (inp.exit_price_usd / e - 1) * 100 : null;

  let mae: number | null = null;
  let mfe: number | null = null;
  let used = 0;
  if (inp.candles && e && e > 0) {
    const iv = inp.candles.intervalSeconds;
    const during = inp.candles.list.filter((c) => c.ts < inp.exit_ts && c.ts + iv > inp.entry_ts);
    used = during.length;
    if (used) {
      const lo = Math.min(...during.map((c) => c.low));
      const hi = Math.max(...during.map((c) => c.high));
      mae = (lo / e - 1) * 100;
      mfe = (hi / e - 1) * 100;
    }
  }

  const s0 = priceAtOrBefore(inp.sol, inp.entry_ts);
  const s1 = priceAtOrBefore(inp.sol, inp.exit_ts);
  const sol = s0 && s1 ? (s1 / s0 - 1) * 100 : null;

  return {
    return_at_exit_pct: ret,
    max_adverse_pct: mae,
    max_favourable_pct: mfe,
    sol_return_pct: sol,
    candles_used: used,
    candle_interval_s: inp.candles?.intervalSeconds ?? null,
  };
}

/** Candle resolution for the hold window: 5-minute up to 72 h, hourly up to 1000 h, else daily. */
export function outcomeResolution(holdSeconds: number): {
  timeframe: 'minute' | 'hour' | 'day';
  aggregate: number;
  interval: number;
} {
  if (holdSeconds <= 72 * 3600) return { timeframe: 'minute', aggregate: 5, interval: 300 };
  if (holdSeconds <= 990 * 3600) return { timeframe: 'hour', aggregate: 1, interval: 3600 };
  return { timeframe: 'day', aggregate: 1, interval: 86_400 };
}
