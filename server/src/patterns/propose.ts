import { bandById, ruleFromBand, type Rule } from '@oasis/shared';
import type { PatternStat } from './mine.js';

/** Hard floor: a rule is never proposed from fewer than 5 positions (TODO phase 5). */
export const MIN_N_FLOOR = 5;

export interface ProposeOptions {
  minN: number;
  /** 0..1 */
  maxWinRate: number;
}

export interface ProposedRule {
  rule: Rule;
  pattern: PatternStat;
}

/**
 * A band becomes a proposed rule when n >= minN (never below 5), win rate <= maxWinRate, and the
 * band lost money in total. A low win rate with a positive total (a few big winners) would give a
 * rule whose own backtest says it costs money, so it is not proposed.
 * Proposed rules default to BLOCK, as in the TODO example; the trader can soften one to CAUTION
 * before signing. Worst win rate first, then larger n. Pure.
 */
export function proposeRules(stats: PatternStat[], opts: ProposeOptions): ProposedRule[] {
  const minN = Math.max(MIN_N_FLOOR, opts.minN);
  return stats
    .filter(
      (s) =>
        s.n >= minN && s.win_rate !== null && s.win_rate <= opts.maxWinRate && s.total_pnl_usd < 0,
    )
    .sort((a, b) => (a.win_rate as number) - (b.win_rate as number) || b.n - a.n)
    .flatMap((s) => {
      const band = bandById(s.feature, s.band);
      if (!band) return [];
      const rule = ruleFromBand(s.feature, band, 'BLOCK');
      const pct = Math.round((s.win_rate as number) * 100);
      return [
        {
          rule: { ...rule, reason: `${rule.reason} (you won ${s.wins} of ${s.n}, ${pct}%)` },
          pattern: s,
        },
      ];
    });
}
