import { describe, expect, it } from 'vitest';
import { BANDS, bandOf, FEATURE_KEYS } from '../src/bands.js';

describe('bands', () => {
  it('has four contiguous bands per feature covering the whole line', () => {
    for (const f of FEATURE_KEYS) {
      const bs = BANDS[f];
      expect(bs).toHaveLength(4);
      expect(bs[0]!.min).toBeNull();
      expect(bs[3]!.max).toBeNull();
      for (let i = 1; i < bs.length; i++) expect(bs[i]!.min).toBe(bs[i - 1]!.max);
    }
  });

  it('uses half-open bands', () => {
    expect(bandOf('pool_age_hours', 5.99)?.id).toBe('lt_6');
    expect(bandOf('pool_age_hours', 6)?.id).toBe('6_24');
    expect(bandOf('pool_age_hours', 168)?.id).toBe('gte_168');
    expect(bandOf('ret_1h_prior', -10)?.id).toBe('-10_10');
    expect(bandOf('holder_count', 10000)?.id).toBe('gte_10000');
  });

  it('returns null for missing values', () => {
    expect(bandOf('holder_count', null)).toBeNull();
    expect(bandOf('holder_count', Number.NaN)).toBeNull();
  });
});
