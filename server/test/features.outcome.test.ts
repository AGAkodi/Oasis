import { describe, expect, it } from 'vitest';
import { computeOutcome, outcomeResolution } from '../src/features/outcome.js';

// Synthetic round numbers, not market data.
describe('computeOutcome', () => {
  it('computes exit return, MAE, MFE over candles overlapping the hold, and SOL return', () => {
    const o = computeOutcome({
      entry_ts: 1000,
      exit_ts: 1900,
      entry_price_usd: 2,
      exit_price_usd: 2.5,
      candles: {
        intervalSeconds: 300,
        list: [
          { ts: 600, open: 1, high: 9, low: 0.1, close: 1, volume_usd: 1 }, // ends 900, before entry: ignored
          { ts: 900, open: 2, high: 2.2, low: 1.5, close: 2, volume_usd: 1 }, // overlaps entry
          { ts: 1500, open: 2, high: 3, low: 1.8, close: 2.5, volume_usd: 1 },
          { ts: 1900, open: 9, high: 99, low: 0.01, close: 9, volume_usd: 1 }, // starts at exit: ignored
        ],
      },
      sol: [
        { ts: 900, price_usd: 100 },
        { ts: 1800, price_usd: 110 },
        { ts: 2000, price_usd: 500 },
      ],
    });
    expect(o.return_at_exit_pct).toBeCloseTo(25, 9);
    expect(o.max_adverse_pct).toBeCloseTo(-25, 9); // low 1.5 vs 2
    expect(o.max_favourable_pct).toBeCloseTo(50, 9); // high 3 vs 2
    expect(o.sol_return_pct).toBeCloseTo(10, 9);
    expect(o.candles_used).toBe(2);
  });

  it('returns nulls instead of guessing when prices are missing', () => {
    const o = computeOutcome({
      entry_ts: 0,
      exit_ts: 60,
      entry_price_usd: null,
      exit_price_usd: 1,
      candles: null,
      sol: [],
    });
    expect(o).toMatchObject({
      return_at_exit_pct: null,
      max_adverse_pct: null,
      max_favourable_pct: null,
      sol_return_pct: null,
    });
  });

  it('picks candle resolution by hold length', () => {
    expect(outcomeResolution(3600).timeframe).toBe('minute');
    expect(outcomeResolution(100 * 3600).timeframe).toBe('hour');
    expect(outcomeResolution(2000 * 3600).timeframe).toBe('day');
  });
});
