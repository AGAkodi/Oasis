/**
 * Fixed bands for pattern mining (TODO phase 3). Bands are half-open [min, max). Percent features
 * (ret_*, size_vs_hourly_vol) are in percent units: 45 means +45%.
 */
export const FEATURE_KEYS = [
  'pool_age_hours',
  'ret_1h_prior',
  'ret_24h_prior',
  'size_vs_hourly_vol',
  'holder_count',
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export interface Band {
  /** Stable id used in pattern rows and rule ids, e.g. `lt_6`, `6_24`, `gte_168`. */
  id: string;
  label: string;
  min: number | null;
  max: number | null;
}

const b = (id: string, label: string, min: number | null, max: number | null): Band => ({
  id,
  label,
  min,
  max,
});

export const BANDS: Record<FeatureKey, readonly Band[]> = {
  pool_age_hours: [
    b('lt_6', 'under 6 h', null, 6),
    b('6_24', '6 to 24 h', 6, 24),
    b('24_168', '1 to 7 days', 24, 168),
    b('gte_168', 'over 7 days', 168, null),
  ],
  ret_1h_prior: [
    b('lt_-10', 'under -10%', null, -10),
    b('-10_10', '-10% to 10%', -10, 10),
    b('10_50', '10% to 50%', 10, 50),
    b('gte_50', 'over 50%', 50, null),
  ],
  ret_24h_prior: [
    b('lt_-20', 'under -20%', null, -20),
    b('-20_20', '-20% to 20%', -20, 20),
    b('20_100', '20% to 100%', 20, 100),
    b('gte_100', 'over 100%', 100, null),
  ],
  size_vs_hourly_vol: [
    b('lt_1', 'under 1%', null, 1),
    b('1_5', '1% to 5%', 1, 5),
    b('5_20', '5% to 20%', 5, 20),
    b('gte_20', 'over 20%', 20, null),
  ],
  holder_count: [
    b('lt_500', 'under 500', null, 500),
    b('500_2000', '500 to 2,000', 500, 2000),
    b('2000_10000', '2,000 to 10,000', 2000, 10000),
    b('gte_10000', 'over 10,000', 10000, null),
  ],
};

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  pool_age_hours: 'Pool age at entry (hours)',
  ret_1h_prior: 'Price move in the hour before entry (%)',
  ret_24h_prior: 'Price move in the 24 h before entry (%)',
  size_vs_hourly_vol: 'Position size vs prior hour volume (%)',
  holder_count: 'Holder count at entry',
};

/** The band a value falls in, or null when the value is missing. */
export function bandOf(feature: FeatureKey, value: number | null | undefined): Band | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  for (const band of BANDS[feature]) {
    if ((band.min === null || value >= band.min) && (band.max === null || value < band.max))
      return band;
  }
  return null;
}
