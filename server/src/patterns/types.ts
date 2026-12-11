import type { FeatureKey, FeatureValues } from '@oasis/shared';

/** A closed position with what phase 5 needs. Pure input for mining, backtests and scoreboard. */
export interface AnalyzedPosition {
  id: string;
  token: string;
  entry_ts: number;
  exit_ts: number | null;
  size_usd: number | null;
  realized_pnl_usd: number | null;
  /** Numeric entry features (point-in-time). Missing is null. */
  features: FeatureValues;
  bands: Partial<Record<FeatureKey, string | null>>;
  /** Latest Judge verdict (autopsy), or null if ungraded. */
  verdict: string | null;
  /** SOL's return over the same hold window, percent units. */
  sol_return_pct: number | null;
}

/** A win is realized PnL above 0 (TODO phase 5). Zero or below is a loss. */
export const isWin = (pnl: number) => pnl > 0;
