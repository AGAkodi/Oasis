import { describe, expect, it } from 'vitest';
import { ruleSchema, STARTER_RULES } from '../src/index.js';

describe('starter rules', () => {
  it('are valid rules built from the fixed bands, labelled as starter rules', () => {
    expect(STARTER_RULES.map((r) => `${r.action} ${r.id}`)).toEqual([
      'BLOCK pool_age_hours_lt_6',
      'BLOCK ret_1h_prior_gte_50',
      'CAUTION holder_count_lt_500',
    ]);
    for (const r of STARTER_RULES) {
      expect(ruleSchema.parse(r)).toEqual(r);
      expect(r.reason).toContain('starter rule');
    }
  });
});
