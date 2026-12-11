import { describe, expect, it } from 'vitest';
import { findSimilar, type BandedPosition } from '../src/agents/similar.js';

// Synthetic positions.
const bands = {
  pool_age_hours: 'lt_6',
  ret_1h_prior: '10_50',
  ret_24h_prior: 'gte_100',
  size_vs_hourly_vol: '1_5',
  holder_count: 'lt_500',
};
const p = (
  id: string,
  entry: number,
  exit: number | null,
  b: Partial<Record<keyof typeof bands, string | null>>,
): BandedPosition => ({
  id,
  token: id,
  entry_ts: entry,
  exit_ts: exit,
  realized_pnl_usd: -1,
  size_usd: 10,
  bands: b,
});

describe('findSimilar', () => {
  const target = p('T', 1000, 2000, bands);

  it('requires at least 3 shared bands; missing bands never match', () => {
    const three = p('A', 100, 200, {
      pool_age_hours: 'lt_6',
      ret_1h_prior: '10_50',
      holder_count: 'lt_500',
    });
    const two = p('B', 100, 200, {
      pool_age_hours: 'lt_6',
      ret_1h_prior: '10_50',
      holder_count: null,
    });
    expect(findSimilar(target, [three, two]).map((s) => s.id)).toEqual(['A']);
    const sparse = p('T2', 1000, 2000, {
      pool_age_hours: 'lt_6',
      ret_1h_prior: null,
      ret_24h_prior: null,
      size_vs_hourly_vol: null,
      holder_count: null,
    });
    expect(findSimilar(sparse, [p('C', 1, 2, bands)])).toEqual([]);
  });

  it('only uses positions that closed before the target entry (no look-ahead)', () => {
    const exitedAfter = p('late', 500, 1500, bands);
    const stillOpen = p('open', 500, null, bands);
    const enteredAfter = p('after', 1100, 1200, bands);
    const ok = p('ok', 500, 900, bands);
    expect(
      findSimilar(target, [exitedAfter, stillOpen, enteredAfter, ok]).map((s) => s.id),
    ).toEqual(['ok']);
  });

  it('returns at most 5, most shared bands first, then most recent exit', () => {
    const many = Array.from({ length: 7 }, (_, i) =>
      p(`m${i}`, 10 + i, 20 + i, { ...bands, holder_count: null, size_vs_hourly_vol: null }),
    );
    const best = p('best', 1, 2, bands);
    const res = findSimilar(target, [...many, best]);
    expect(res).toHaveLength(5);
    expect(res[0]!.id).toBe('best');
    expect(res[1]!.id).toBe('m6');
  });
});
