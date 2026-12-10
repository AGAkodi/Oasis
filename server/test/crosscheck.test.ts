import { describe, expect, it } from 'vitest';
import type { WalletPnlToken } from '../src/coingecko/schemas.js';
import { crosscheckPnl } from '../src/ingest/crosscheck.js';
import type { BuildResult, PositionRecord } from '../src/ingest/positions.js';

// Synthetic inputs, not market data.
const pos = (
  token: string,
  pnl: number,
  status: PositionRecord['status'] = 'CLOSED',
): PositionRecord => ({
  id: token,
  wallet: 'W',
  token,
  pool_address: 'P',
  entry_ts: 0,
  exit_ts: 60,
  entry_price_usd: 1,
  exit_price_usd: 1,
  size_usd: 100,
  qty: 1,
  sold_qty: 1,
  proceeds_usd: 100 + pnl,
  realized_pnl_usd: pnl,
  hold_minutes: 1,
  status,
  entry_trade_ids: ['a'],
  exit_trade_ids: ['b'],
});
const cg = (address: string, realized: number): WalletPnlToken => ({
  network: 'solana',
  address,
  name: null,
  symbol: address,
  decimals: 6,
  realized_pnl_usd: String(realized),
  unrealized_pnl_usd: null,
  average_buy_price_usd: null,
  average_sell_price_usd: null,
  total_buy_count: 1,
  total_sell_count: 1,
  total_buy_token_amount: null,
  total_sell_token_amount: null,
  total_buy_usd: null,
  total_sell_usd: null,
});
const build = (positions: PositionRecord[], unmatched: string[] = []): BuildResult => ({
  positions,
  stats: {
    trades: 0,
    anomalous_excluded: 0,
    legs: 0,
    unmatched_sells: unmatched.map((token) => ({ trade_id: 'x', token, qty: 1, usd: 1 })),
  },
});

describe('crosscheckPnl', () => {
  it('passes within 5% with no reason', () => {
    const c = crosscheckPnl(build([pos('A', 100), pos('B', -50)]), [cg('A', 102), cg('B', -50)]);
    expect(c.diff_usd).toBeCloseTo(-2, 9);
    // cg total 102 - 50 = 52; diff -2 / 52 = -3.846%
    expect(c.diff_pct).toBeCloseTo(-3.8462, 3);
    expect(c.over_threshold).toBe(false);
    expect(c.reason).toBeNull();
  });

  it('explains a gap over 5% using flags from the data', () => {
    const c = crosscheckPnl(build([pos('A', 100), pos('B', 10, 'PARTIAL')], ['A']), [
      cg('A', 200),
      cg('B', 10),
    ]);
    expect(c.over_threshold).toBe(true);
    expect(c.reason).toMatch(/A -\$100\.00 \(has sells with no earlier buy in the window\)/);
  });
});
