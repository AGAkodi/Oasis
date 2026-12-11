import { BANDS, FEATURE_KEYS, FEATURE_LABELS, type FeatureKey } from '@oasis/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { patterns } from '../db/schema.js';
import { isWin, type AnalyzedPosition } from './types.js';

export interface PatternStat {
  feature: FeatureKey;
  band: string;
  label: string;
  n: number;
  wins: number;
  losses: number;
  /** wins / n, 0..1. Null when n is 0. */
  win_rate: number | null;
  avg_pnl_usd: number | null;
  total_pnl_usd: number;
}

export interface MineResult {
  stats: PatternStat[];
  /** Positions with a realized PnL, i.e. the population every n is drawn from. */
  positions_with_pnl: number;
  /** Per feature: positions whose band is missing (not counted in any band). */
  missing: Record<FeatureKey, number>;
}

/** For each feature and band: n, wins, losses, win rate, average and total PnL. Pure. */
export function minePatterns(positions: AnalyzedPosition[]): MineResult {
  const known = positions.filter((p) => p.realized_pnl_usd !== null);
  const stats: PatternStat[] = [];
  const missing = {} as Record<FeatureKey, number>;
  for (const feature of FEATURE_KEYS) {
    missing[feature] = known.filter((p) => !p.bands[feature]).length;
    for (const band of BANDS[feature]) {
      const inBand = known.filter((p) => p.bands[feature] === band.id);
      const pnls = inBand.map((p) => p.realized_pnl_usd as number);
      const wins = pnls.filter(isWin).length;
      const total = pnls.reduce((a, b) => a + b, 0);
      stats.push({
        feature,
        band: band.id,
        label: `${FEATURE_LABELS[feature]}: ${band.label}`,
        n: inBand.length,
        wins,
        losses: inBand.length - wins,
        win_rate: inBand.length ? wins / inBand.length : null,
        avg_pnl_usd: inBand.length ? total / inBand.length : null,
        total_pnl_usd: total,
      });
    }
  }
  return { stats, positions_with_pnl: known.length, missing };
}

/** Replace the wallet's pattern rows. */
export async function storePatterns(db: Db, wallet: string, stats: PatternStat[], now: number) {
  await db.delete(patterns).where(sql`${patterns.wallet} = ${wallet}`);
  if (!stats.length) return;
  await db.insert(patterns).values(
    stats.map((s) => ({
      wallet,
      feature: s.feature,
      band: s.band,
      n: s.n,
      wins: s.wins,
      losses: s.losses,
      win_rate: s.win_rate,
      avg_pnl_usd: s.avg_pnl_usd,
      total_pnl_usd: s.total_pnl_usd,
      updated_at: now,
    })),
  );
}
