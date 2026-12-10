import { FEATURE_KEYS, type FeatureKey } from '@oasis/shared';

export interface BandedPosition {
  id: string;
  token: string;
  entry_ts: number;
  exit_ts: number | null;
  realized_pnl_usd: number | null;
  size_usd: number | null;
  /** Band id per feature, null when the feature is missing. */
  bands: Partial<Record<FeatureKey, string | null>>;
}

export interface SimilarPosition extends BandedPosition {
  shared_bands: FeatureKey[];
}

export const MIN_SHARED_BANDS = 3;
export const MAX_SIMILAR = 5;

/** Features where both positions have a band and the bands are equal. Missing never matches. */
export function sharedBands(a: BandedPosition, b: BandedPosition): FeatureKey[] {
  return FEATURE_KEYS.filter((k) => {
    const x = a.bands[k];
    const y = b.bands[k];
    return x != null && y != null && x === y;
  });
}

/**
 * Up to 5 past closed positions of the same wallet sharing at least 3 of the 5 bands with the
 * target. A candidate must have entered AND exited before the target's entry: its result is shown
 * to the agents, and a result known only after the target entry would be look-ahead.
 * Ordered by bands shared (desc), then most recent exit. Pure.
 */
export function findSimilar(
  target: BandedPosition,
  candidates: BandedPosition[],
): SimilarPosition[] {
  return candidates
    .filter(
      (c) =>
        c.id !== target.id &&
        c.entry_ts < target.entry_ts &&
        c.exit_ts !== null &&
        c.exit_ts <= target.entry_ts,
    )
    .map((c) => ({ ...c, shared_bands: sharedBands(target, c) }))
    .filter((c) => c.shared_bands.length >= MIN_SHARED_BANDS)
    .sort(
      (a, b) =>
        b.shared_bands.length - a.shared_bands.length || (b.exit_ts ?? 0) - (a.exit_ts ?? 0),
    )
    .slice(0, MAX_SIMILAR);
}
