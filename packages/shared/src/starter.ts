import { bandById, ruleFromBand, type Rule, type RuleAction } from './rules.js';
import type { FeatureKey } from './bands.js';

/**
 * Starter rules: standard bands any trader may adopt before their own history proposes rules.
 * Built from the same fixed bands as mined rules, so nothing new is invented. Their backtest on the
 * trader's wallet is shown as usual (often n = 0). Not evidence that the rule works.
 */
const STARTERS: [FeatureKey, string, RuleAction][] = [
  ['pool_age_hours', 'lt_6', 'BLOCK'],
  ['ret_1h_prior', 'gte_50', 'BLOCK'],
  ['holder_count', 'lt_500', 'CAUTION'],
];

export const STARTER_RULES: readonly Rule[] = STARTERS.map(([feature, id, action]) => {
  const band = bandById(feature, id);
  if (!band) throw new Error(`starter rule band ${feature}/${id} not found`);
  const rule = ruleFromBand(feature, band, action);
  return { ...rule, reason: `${rule.reason} (starter rule, not mined from your trades)` };
});

export const isStarterRuleId = (id: string) => STARTER_RULES.some((r) => r.id === id);
