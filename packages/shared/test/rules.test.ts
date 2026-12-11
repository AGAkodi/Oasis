import { describe, expect, it } from 'vitest';
import { BANDS } from '../src/bands.js';
import { evaluateRule, evaluateRules, ruleFromBand, ruleSchema, type Rule } from '../src/rules.js';

const r = (over: Partial<Rule>): Rule =>
  ruleSchema.parse({
    id: 'x',
    feature: 'pool_age_hours',
    op: '<',
    value: 6,
    action: 'BLOCK',
    reason: 'young pool',
    ...over,
  });

describe('rule DSL', () => {
  it('matches the TODO example and fires on the right side of the threshold', () => {
    const rule = r({ id: 'pool_age_hours_lt_6' });
    expect(evaluateRule(rule, { pool_age_hours: 5.9 }).status).toBe('FIRED');
    expect(evaluateRule(rule, { pool_age_hours: 6 }).status).toBe('NOT_FIRED');
  });

  it('supports every op, with between half-open', () => {
    expect(evaluateRule(r({ op: '<=', value: 6 }), { pool_age_hours: 6 }).status).toBe('FIRED');
    expect(evaluateRule(r({ op: '>', value: 6 }), { pool_age_hours: 6 }).status).toBe('NOT_FIRED');
    expect(evaluateRule(r({ op: '>=', value: 6 }), { pool_age_hours: 6 }).status).toBe('FIRED');
    const between = r({ op: 'between', value: [6, 24] });
    expect(evaluateRule(between, { pool_age_hours: 6 }).status).toBe('FIRED');
    expect(evaluateRule(between, { pool_age_hours: 24 }).status).toBe('NOT_FIRED');
  });

  it('does not fire on a missing feature and says so', () => {
    const res = evaluateRule(r({ feature: 'holder_count', value: 500 }), { holder_count: null });
    expect(res.status).toBe('NO_DATA');
    expect(res.message).toMatch(/holder_count is missing/);
  });

  it('BLOCK beats CAUTION', () => {
    const ev = evaluateRules([r({ id: 'a', action: 'CAUTION' }), r({ id: 'b', action: 'BLOCK' })], {
      pool_age_hours: 1,
    });
    expect(ev.decision).toBe('BLOCK');
    expect(evaluateRules([r({ id: 'a', action: 'CAUTION' })], { pool_age_hours: 1 }).decision).toBe(
      'CAUTION',
    );
    expect(evaluateRules([r({})], { pool_age_hours: 10 }).decision).toBeNull();
  });

  it('rejects malformed rules', () => {
    expect(() => r({ op: 'between', value: 6 })).toThrow();
    expect(() => r({ op: '<', value: [1, 2] })).toThrow();
    expect(() => r({ op: 'between', value: [5, 2] })).toThrow();
  });

  it('builds a rule for each band that fires exactly on that band', () => {
    const [lt6, b6_24, , gte168] = BANDS.pool_age_hours;
    expect(ruleFromBand('pool_age_hours', lt6!, 'BLOCK')).toMatchObject({
      id: 'pool_age_hours_lt_6',
      op: '<',
      value: 6,
    });
    expect(ruleFromBand('pool_age_hours', b6_24!, 'BLOCK')).toMatchObject({
      id: 'pool_age_hours_between_6_24',
      op: 'between',
      value: [6, 24],
    });
    expect(ruleFromBand('pool_age_hours', gte168!, 'BLOCK').id).toBe('pool_age_hours_gte_168');
    expect(ruleFromBand('ret_1h_prior', BANDS.ret_1h_prior[0]!, 'CAUTION').id).toBe(
      'ret_1h_prior_lt_m10',
    );
    for (const band of BANDS.ret_24h_prior) {
      const rule = ruleSchema.parse(ruleFromBand('ret_24h_prior', band, 'BLOCK'));
      const mid =
        band.min === null
          ? (band.max as number) - 1
          : band.max === null
            ? band.min + 1
            : (band.min + band.max) / 2;
      expect(evaluateRule(rule, { ret_24h_prior: mid }).status).toBe('FIRED');
    }
  });
});
