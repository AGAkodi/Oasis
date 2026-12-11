import { evaluateRule, type Rule } from '@oasis/shared';
import { isWin, type AnalyzedPosition } from './types.js';

export interface Backtest {
  rule_ids: string[];
  /** Closed positions with a realized PnL that the rule(s) were tested on. */
  n: number;
  /** Positions where a rule could not be evaluated (feature missing). Kept, never skipped. */
  no_data: number;
  skipped: number;
  skipped_losses: number;
  skipped_wins: number;
  /** Sum of |PnL| of skipped losing positions. */
  losses_avoided_usd: number;
  /** Sum of PnL of skipped winning positions. */
  gains_missed_usd: number;
  /** losses_avoided - gains_missed. Positive means the rule(s) would have helped. */
  net_effect_usd: number;
}

/**
 * Replay rules over closed positions: a position is skipped if any rule fires on its entry
 * features. BLOCK and CAUTION both count as skipping here (the trader asked to be warned).
 * A rule on a missing feature does not fire. Pure.
 */
export function backtestRules(rules: Rule[], positions: AnalyzedPosition[]): Backtest {
  const known = positions.filter((p) => p.realized_pnl_usd !== null);
  let skipped = 0;
  let skippedLosses = 0;
  let lossesAvoided = 0;
  let gainsMissed = 0;
  let noData = 0;
  for (const p of known) {
    const results = rules.map((r) => evaluateRule(r, p.features));
    const fired = results.some((r) => r.status === 'FIRED');
    if (!fired && results.some((r) => r.status === 'NO_DATA')) noData++;
    if (!fired) continue;
    const pnl = p.realized_pnl_usd as number;
    skipped++;
    if (isWin(pnl)) gainsMissed += pnl;
    else {
      skippedLosses++;
      lossesAvoided += -pnl;
    }
  }
  return {
    rule_ids: rules.map((r) => r.id),
    n: known.length,
    no_data: noData,
    skipped,
    skipped_losses: skippedLosses,
    skipped_wins: skipped - skippedLosses,
    losses_avoided_usd: lossesAvoided,
    gains_missed_usd: gainsMissed,
    net_effect_usd: lossesAvoided - gainsMissed,
  };
}

export const backtestRule = (rule: Rule, positions: AnalyzedPosition[]) =>
  backtestRules([rule], positions);

/**
 * Rule review (phase 9): an accepted rule is flagged for removal when its backtest over the latest
 * closed positions turns negative (it would have skipped more gains than losses it avoided).
 */
export function reviewRules(rules: Rule[], positions: AnalyzedPosition[]) {
  return rules.map((r) => {
    const b = backtestRule(r, positions);
    return {
      rule_id: r.id,
      n: b.n,
      skipped: b.skipped,
      net_effect_usd: b.net_effect_usd,
      flag_for_removal: b.n > 0 && b.net_effect_usd < 0,
    };
  });
}
