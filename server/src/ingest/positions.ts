import { QUOTE_TOKEN_SET } from '@oasis/shared';
import type { PositionStatus } from '../db/schema.js';

/** The fields of a stored trade that position building needs. */
export interface TradeInput {
  id: string;
  ts: number;
  from_token: string;
  to_token: string;
  from_amount: string;
  to_amount: string;
  price_from_usd: string | null;
  price_to_usd: string | null;
  volume_usd: string | null;
  pool_address: string;
  is_anomalous: boolean;
}

export interface Leg {
  trade_id: string;
  ts: number;
  token: string;
  side: 'BUY' | 'SELL';
  qty: number;
  /** USD value of this leg, or null when CoinGecko gave no price. Never estimated. */
  usd: number | null;
  pool_address: string;
}

const num = (s: string | null): number | null => {
  if (s === null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** USD value of a leg: amount x that token's USD price, else the swap's volume, else null. */
function legUsd(amount: number, price: string | null, volume: string | null): number | null {
  const p = num(price);
  if (p !== null) return amount * p;
  return num(volume);
}

/**
 * A swap into a non-quote token is a buy of it; a swap out of a non-quote token is a sell of it.
 * A token-to-token swap is both (TODO phase 2). Quote tokens: SOL, wSOL, USDC, USDT.
 */
export function tradeToLegs(t: TradeInput): Leg[] {
  const legs: Leg[] = [];
  if (!QUOTE_TOKEN_SET.has(t.from_token)) {
    const qty = Number(t.from_amount);
    legs.push({
      trade_id: t.id,
      ts: t.ts,
      token: t.from_token,
      side: 'SELL',
      qty,
      usd: legUsd(qty, t.price_from_usd, t.volume_usd),
      pool_address: t.pool_address,
    });
  }
  if (!QUOTE_TOKEN_SET.has(t.to_token)) {
    const qty = Number(t.to_amount);
    legs.push({
      trade_id: t.id,
      ts: t.ts,
      token: t.to_token,
      side: 'BUY',
      qty,
      usd: legUsd(qty, t.price_to_usd, t.volume_usd),
      pool_address: t.pool_address,
    });
  }
  return legs;
}

export interface PositionRecord {
  id: string;
  wallet: string;
  token: string;
  pool_address: string;
  entry_ts: number;
  exit_ts: number | null;
  entry_price_usd: number | null;
  exit_price_usd: number | null;
  size_usd: number | null;
  qty: number;
  sold_qty: number;
  proceeds_usd: number | null;
  realized_pnl_usd: number | null;
  hold_minutes: number | null;
  status: PositionStatus;
  entry_trade_ids: string[];
  exit_trade_ids: string[];
}

export interface UnmatchedSell {
  trade_id: string;
  token: string;
  qty: number;
  usd: number | null;
}

export interface BuildResult {
  positions: PositionRecord[];
  stats: {
    trades: number;
    anomalous_excluded: number;
    legs: number;
    /** Sells (or parts of sells) with no earlier buy in the data: no cost basis, so no PnL. */
    unmatched_sells: UnmatchedSell[];
  };
}

export interface BuildOptions {
  includeAnomalous?: boolean;
  /** A position closes when what is left is at most this fraction of the quantity bought. */
  dustFraction?: number;
}

export const DEFAULT_DUST_FRACTION = 0.005;

interface Lot {
  qty: number;
  /** Cost of the remaining qty, or null if unknown. */
  cost: number | null;
}

interface Open {
  rec: PositionRecord;
  lots: Lot[];
  cost: number | null;
  costSold: number | null;
}

const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

/**
 * Pair a wallet's trades into positions, FIFO per token. A position opens at the first buy when
 * the wallet holds none of the token, adds later buys, and closes when the remainder is dust.
 * Partial exits leave it PARTIAL; no sells leaves it OPEN. Pure function.
 */
export function buildPositions(
  wallet: string,
  trades: TradeInput[],
  opts: BuildOptions = {},
): BuildResult {
  const dust = opts.dustFraction ?? DEFAULT_DUST_FRACTION;
  const used = trades.filter((t) => opts.includeAnomalous || !t.is_anomalous);
  const legs = used
    .flatMap(tradeToLegs)
    .sort(
      (a, b) => a.ts - b.ts || a.trade_id.localeCompare(b.trade_id) || (a.side === 'BUY' ? -1 : 1),
    );

  const open = new Map<string, Open>();
  const done: PositionRecord[] = [];
  const unmatched: UnmatchedSell[] = [];

  for (const leg of legs) {
    let cur = open.get(leg.token);
    if (leg.side === 'BUY') {
      if (!cur) {
        cur = {
          rec: {
            id: `${wallet}:${leg.token}:${leg.trade_id}`,
            wallet,
            token: leg.token,
            pool_address: leg.pool_address,
            entry_ts: leg.ts,
            exit_ts: null,
            entry_price_usd: null,
            exit_price_usd: null,
            size_usd: null,
            qty: 0,
            sold_qty: 0,
            proceeds_usd: 0,
            realized_pnl_usd: null,
            hold_minutes: null,
            status: 'OPEN',
            entry_trade_ids: [],
            exit_trade_ids: [],
          },
          lots: [],
          cost: 0,
          costSold: 0,
        };
        open.set(leg.token, cur);
      }
      cur.lots.push({ qty: leg.qty, cost: leg.usd });
      cur.rec.qty += leg.qty;
      cur.cost = add(cur.cost, leg.usd);
      if (!cur.rec.entry_trade_ids.includes(leg.trade_id))
        cur.rec.entry_trade_ids.push(leg.trade_id);
      continue;
    }

    // SELL
    if (!cur) {
      unmatched.push({ trade_id: leg.trade_id, token: leg.token, qty: leg.qty, usd: leg.usd });
      continue;
    }
    let left = leg.qty;
    let matchedCost: number | null = 0;
    while (left > 0 && cur.lots.length) {
      const lot = cur.lots[0] as Lot;
      const take = Math.min(left, lot.qty);
      const part = lot.cost === null ? null : (lot.cost * take) / lot.qty;
      matchedCost = add(matchedCost, part);
      lot.cost = lot.cost === null || part === null ? null : lot.cost - part;
      lot.qty -= take;
      left -= take;
      if (lot.qty <= 0) cur.lots.shift();
    }
    const matched = leg.qty - left;
    if (left > 0) {
      unmatched.push({
        trade_id: leg.trade_id,
        token: leg.token,
        qty: left,
        usd: leg.usd === null ? null : (leg.usd * left) / leg.qty,
      });
    }
    const proceeds = leg.usd === null ? null : (leg.usd * matched) / leg.qty;
    cur.rec.sold_qty += matched;
    cur.rec.proceeds_usd = add(cur.rec.proceeds_usd, proceeds);
    cur.costSold = add(cur.costSold, matchedCost);
    cur.rec.exit_ts = leg.ts;
    if (!cur.rec.exit_trade_ids.includes(leg.trade_id)) cur.rec.exit_trade_ids.push(leg.trade_id);

    const remaining = cur.lots.reduce((s, l) => s + l.qty, 0);
    if (remaining <= dust * cur.rec.qty) {
      finalise(cur, 'CLOSED');
      done.push(cur.rec);
      open.delete(leg.token);
    }
  }

  for (const cur of open.values()) {
    finalise(cur, cur.rec.sold_qty > 0 ? 'PARTIAL' : 'OPEN');
    done.push(cur.rec);
  }

  done.sort((a, b) => a.entry_ts - b.entry_ts || a.id.localeCompare(b.id));
  return {
    positions: done,
    stats: {
      trades: trades.length,
      anomalous_excluded: trades.length - used.length,
      legs: legs.length,
      unmatched_sells: unmatched,
    },
  };
}

function finalise(cur: Open, status: PositionStatus): void {
  const r = cur.rec;
  r.status = status;
  r.size_usd = cur.cost;
  r.entry_price_usd = cur.cost === null || r.qty === 0 ? null : cur.cost / r.qty;
  if (r.sold_qty > 0) {
    r.exit_price_usd = r.proceeds_usd === null ? null : r.proceeds_usd / r.sold_qty;
    r.realized_pnl_usd =
      r.proceeds_usd === null || cur.costSold === null ? null : r.proceeds_usd - cur.costSold;
  } else {
    r.proceeds_usd = null;
    r.exit_ts = null;
  }
  r.hold_minutes = status === 'CLOSED' && r.exit_ts !== null ? (r.exit_ts - r.entry_ts) / 60 : null;
}
