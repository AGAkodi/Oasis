import { describe, expect, it } from 'vitest';
import type { Candle, HolderPoint } from '../src/coingecko/endpoints.js';
import {
  closedCandles,
  closedHolderPoints,
  computeEntryFeatures,
  holderCountAt,
  priorHourCandle,
  priorMove,
  volume24hPrior,
  type EntryInputs,
} from '../src/features/entry.js';
import { assertBefore, LookAheadError } from '../src/features/guard.js';
import { fixture } from './helpers.js';

// Real fixture: LIANG/SOL hourly candles fetched with before_timestamp = 1796709378
// (2026-12-08T05:56:18Z). The API also returned the 05:00 candle, which contains the entry and
// closes at 06:00, i.e. after it.
const ENTRY = 1_796_709_378;
const H = 3600;
const raw = (
  fixture('day0/pool_ohlcv_hour_before_entry.json') as {
    data: { attributes: { ohlcv_list: number[][] } };
  }
).data.attributes.ohlcv_list;
const realCandles: Candle[] = raw
  .map(([ts, open, high, low, close, volume_usd]) => ({
    ts: ts!,
    open: open!,
    high: high!,
    low: low!,
    close: close!,
    volume_usd: volume_usd!,
  }))
  .sort((a, b) => a.ts - b.ts);

// Planted future candle: one hour after the entry, with an absurd price and volume.
const PLANTED: Candle = {
  ts: ENTRY - (ENTRY % H) + H,
  open: 1,
  high: 1000,
  low: 1,
  close: 999,
  volume_usd: 1e12,
};
const withPlanted = [...realCandles, PLANTED].sort((a, b) => a.ts - b.ts);

const holdersRaw = (
  fixture('day0/holders_chart_30.json') as {
    data: { attributes: { token_holders_list: [string, number][] } };
  }
).data.attributes.token_holders_list;
const holders: HolderPoint[] = holdersRaw.map(([iso, n]) => ({
  ts: Date.parse(iso) / 1000,
  holder_count: n,
}));

function inputs(candles: Candle[], overrides: Partial<EntryInputs> = {}): EntryInputs {
  return {
    position: {
      id: 'p',
      token: 'T',
      pool_address: 'P',
      entry_ts: ENTRY,
      size_usd: 100,
      entry_price_usd: 0.0002,
    },
    pool: { created_at: Date.parse('2026-12-03T01:07:50Z') / 1000, retrieved_at: ENTRY + 99_999 },
    candles: {
      list: closedCandles(candles, H, ENTRY),
      intervalSeconds: H,
      retrieved_at: ENTRY + 99_999,
    },
    holders: {
      points: closedHolderPoints(holders, ENTRY),
      days: '30',
      retrieved_at: ENTRY + 99_999,
    },
    current: null,
    now: ENTRY + 7 * 86_400,
    currentOnlyMaxAgeHours: 6,
    ...overrides,
  };
}

describe('point-in-time guard', () => {
  it('assertBefore throws for anything known after the entry', () => {
    expect(() => assertBefore(ENTRY, ENTRY)).not.toThrow();
    expect(() => assertBefore(ENTRY + 1, ENTRY)).toThrow(LookAheadError);
  });

  it('excludes the planted future candle and the candle containing the entry', () => {
    const closed = closedCandles(withPlanted, H, ENTRY);
    expect(closed.find((c) => c.ts === PLANTED.ts)).toBeUndefined();
    expect(closed.find((c) => c.ts === Date.parse('2026-12-08T05:00:00Z') / 1000)).toBeUndefined();
    expect(closed.every((c) => c.ts + H <= ENTRY)).toBe(true);
    expect(closed).toHaveLength(47);
  });

  it('gives identical features with or without the planted candle', () => {
    const a = computeEntryFeatures(inputs(realCandles));
    const b = computeEntryFeatures(inputs(withPlanted));
    expect(b.features).toEqual(a.features);
    expect(b.evidence).toEqual(a.evidence);
    for (const e of b.evidence)
      if (e.as_of !== null && e.point_in_time) expect(e.as_of).toBeLessThanOrEqual(ENTRY);
  });

  it('throws when feature code is called directly with the planted candle', () => {
    expect(() => priorMove(withPlanted, H, ENTRY, H)).toThrow(LookAheadError);
    expect(() => volume24hPrior(withPlanted, H, ENTRY)).toThrow(LookAheadError);
    expect(() => priorHourCandle(withPlanted, H, ENTRY)).toThrow(LookAheadError);
    // even the real candle containing the entry is rejected
    expect(() => priorMove(realCandles, H, ENTRY, H)).toThrow(LookAheadError);
  });

  it('only uses holder points whose day ended before the entry', () => {
    const closed = closedHolderPoints(holders, ENTRY);
    // entry is on 2026-12-08; the point labelled 12-08 (527) is that day's count, so excluded
    expect(closed.at(-1)).toEqual({
      ts: Date.parse('2026-12-07T00:00:00Z') / 1000,
      holder_count: 343,
    });
    expect(() => holderCountAt(holders, ENTRY)).toThrow(LookAheadError);
  });
});

describe('computeEntryFeatures on the real fixture (hand-computed)', () => {
  const { features, evidence } = computeEntryFeatures(inputs(realCandles));

  it('computes prior moves from the last closed candle (04:00-05:00)', () => {
    // last close 0.0001861427867372727 (04:00 candle); 1h before: 0.00015222724216792233 (03:00)
    // 0.000186142787 / 0.000152227242 - 1 = +22.2796%
    expect(features.ret_1h_prior.value).toBeCloseTo(22.279550024, 6);
    expect(features.ret_1h_prior.band).toBe('10_50');
    // 24h before: 0.00006609451303158017 (2026-12-07 04:00) -> +181.6312%
    expect(features.ret_24h_prior.value).toBeCloseTo(181.631225043, 6);
    expect(features.ret_24h_prior.band).toBe('gte_100');
  });

  it('sums 24 closed hourly volumes and uses the 04:00 hour for size ratio', () => {
    expect(features.vol_24h_prior_usd.value).toBeCloseTo(299651.666963, 4);
    // 100 / 8166.306892010518 = 1.2245%
    expect(features.size_vs_hourly_vol.value).toBeCloseTo(1.224543, 5);
    expect(features.size_vs_hourly_vol.band).toBe('1_5');
  });

  it('computes pool age and holder count', () => {
    // 2026-12-08T05:56:18Z - 2026-12-03T01:07:50Z = 124.8078 h
    expect(features.pool_age_hours.value).toBeCloseTo(124.80778, 4);
    expect(features.pool_age_hours.band).toBe('24_168');
    expect(features.holder_count.value).toBe(343);
    expect(features.holder_count.band).toBe('lt_500');
  });

  it('links every non-null feature to an evidence row with the same value', () => {
    for (const f of Object.values(features)) {
      if (f.value === null) continue;
      const e = evidence.find((x) => x.key === f.evidence_key);
      expect(e?.value).toBe(f.value);
    }
  });

  it('leaves current-only fields null for old entries, with a reason', () => {
    expect(features.liquidity_usd.value).toBeNull();
    expect(features.liquidity_usd.missing_reason).toMatch(/current-only/);
  });
});

describe('missing data and current-only fields', () => {
  it('names missing data instead of filling it', () => {
    const { features } = computeEntryFeatures(inputs([], { holders: null, pool: null }));
    for (const k of [
      'pool_age_hours',
      'ret_1h_prior',
      'ret_24h_prior',
      'vol_24h_prior_usd',
      'size_vs_hourly_vol',
      'holder_count',
    ] as const) {
      expect(features[k].value).toBeNull();
      expect(features[k].missing_reason).toBeTruthy();
    }
  });

  it('uses current-only data for a very recent entry and flags it as not point-in-time', () => {
    const { features, evidence } = computeEntryFeatures(
      inputs(realCandles, {
        now: ENTRY + 2 * H,
        current: {
          retrieved_at: ENTRY + 2 * H,
          liquidity_usd: 27177.6364,
          gt_score: 68.9,
          top10_pct: 27.86,
          mint_authority: 'no',
          freeze_authority: 'no',
        },
      }),
    );
    expect(features.liquidity_usd.value).toBe(27177.6364);
    const e = evidence.find((x) => x.key === 'liquidity_usd');
    expect(e?.point_in_time).toBe(false);
  });
});
