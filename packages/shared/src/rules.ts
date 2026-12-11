import { z } from 'zod';
import { BANDS, FEATURE_KEYS, FEATURE_LABELS, type Band, type FeatureKey } from './bands.js';
import { sha256Canonical } from './hash.js';

/**
 * Rule DSL (TODO phase 5). A rule fires when the feature value satisfies `op value`.
 * `between` is half-open, [lo, hi), matching the bands. A rule on a missing feature never fires
 * and says so.
 */
export const RULE_OPS = ['<', '<=', '>', '>=', 'between'] as const;
export const RULE_ACTIONS = ['BLOCK', 'CAUTION'] as const;
export type RuleOp = (typeof RULE_OPS)[number];
export type RuleAction = (typeof RULE_ACTIONS)[number];

export const ruleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_.-]+$/),
    feature: z.enum(FEATURE_KEYS),
    op: z.enum(RULE_OPS),
    value: z.union([z.number(), z.tuple([z.number(), z.number()])]),
    action: z.enum(RULE_ACTIONS),
    reason: z.string().min(1),
  })
  .refine((r) => (r.op === 'between') === Array.isArray(r.value), {
    message: 'between needs [lo, hi]; other ops need a number',
  })
  .refine((r) => !Array.isArray(r.value) || r.value[0] < r.value[1], {
    message: 'between needs lo < hi',
  });
export type Rule = z.infer<typeof ruleSchema>;

export type RuleStatus = 'FIRED' | 'NOT_FIRED' | 'NO_DATA';

export interface RuleResult {
  rule_id: string;
  action: RuleAction;
  status: RuleStatus;
  value: number | null;
  message: string;
}

export type FeatureValues = Partial<Record<FeatureKey, number | null | undefined>>;

function test(op: RuleOp, v: number, target: number | [number, number]): boolean {
  if (op === 'between') {
    const [lo, hi] = target as [number, number];
    return v >= lo && v < hi;
  }
  const t = target as number;
  switch (op) {
    case '<':
      return v < t;
    case '<=':
      return v <= t;
    case '>':
      return v > t;
    case '>=':
      return v >= t;
  }
}

export function evaluateRule(rule: Rule, features: FeatureValues): RuleResult {
  const v = features[rule.feature];
  if (v === null || v === undefined || !Number.isFinite(v)) {
    return {
      rule_id: rule.id,
      action: rule.action,
      status: 'NO_DATA',
      value: null,
      message: `${rule.id} did not fire: ${rule.feature} is missing`,
    };
  }
  const fired = test(rule.op, v, rule.value);
  return {
    rule_id: rule.id,
    action: rule.action,
    status: fired ? 'FIRED' : 'NOT_FIRED',
    value: v,
    message: fired ? `${rule.action}: ${rule.reason}` : `${rule.id} did not fire`,
  };
}

export interface RulesEvaluation {
  results: RuleResult[];
  fired: RuleResult[];
  /** BLOCK if any BLOCK rule fired, else CAUTION if any CAUTION fired, else null. */
  decision: RuleAction | null;
}

export function evaluateRules(rules: Rule[], features: FeatureValues): RulesEvaluation {
  const results = rules.map((r) => evaluateRule(r, features));
  const fired = results.filter((r) => r.status === 'FIRED');
  const decision = fired.some((r) => r.action === 'BLOCK')
    ? 'BLOCK'
    : fired.length
      ? 'CAUTION'
      : null;
  return { results, fired, decision };
}

const num = (x: number) => String(x).replace('-', 'm').replace('.', 'p');

/** The rule that matches exactly one band. Ids like `pool_age_hours_lt_6` (TODO example). */
export function ruleFromBand(feature: FeatureKey, band: Band, action: RuleAction): Rule {
  const label = FEATURE_LABELS[feature].replace(/ \(.*\)$/, '');
  const reason = `${label} is ${band.label}`;
  if (band.min === null && band.max !== null) {
    return {
      id: `${feature}_lt_${num(band.max)}`,
      feature,
      op: '<',
      value: band.max,
      action,
      reason,
    };
  }
  if (band.max === null && band.min !== null) {
    return {
      id: `${feature}_gte_${num(band.min)}`,
      feature,
      op: '>=',
      value: band.min,
      action,
      reason,
    };
  }
  if (band.min !== null && band.max !== null) {
    return {
      id: `${feature}_between_${num(band.min)}_${num(band.max)}`,
      feature,
      op: 'between',
      value: [band.min, band.max],
      action,
      reason,
    };
  }
  throw new Error(`ruleFromBand: band ${band.id} has no bounds`);
}

export function bandById(feature: FeatureKey, bandId: string): Band | undefined {
  return BANDS[feature].find((b) => b.id === bandId);
}

/**
 * The value stored on-chain as `rules_hash` (TODO phase 7): SHA-256 of canonical JSON of the
 * accepted rules sorted by id, each with its full definition.
 */
export function rulebookHash(rules: Rule[]): string {
  const sorted = [...rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sha256Canonical(sorted.map((r) => ({ id: r.id, definition: r })));
}
