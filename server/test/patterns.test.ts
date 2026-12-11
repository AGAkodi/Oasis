import { describe, expect, it } from 'vitest';
import type { Rule } from '@oasis/shared';
import { backtestRule, backtestRules, reviewRules } from '../src/patterns/backtest.js';
import { minePatterns, type PatternStat } from '../src/patterns/mine.js';
import { proposeRules } from '../src/patterns/propose.js';
import { scoreboard } from '../src/patterns/scoreboard.js';
import type { AnalyzedPosition } from '../src/patterns/types.js';

/**
 * Hand-built test inputs for pure logic (not CoinGecko data). Every expected value below is
 * computed by hand in the comments.
 */
const pos = (
  id: string,
  size: number,
  pnl: number | null,
  age: number | null,
  holders: number | null,
  verdict: string | null,
  sol: number | null,
): AnalyzedPosition => ({
  id,
  token: id,
  entry_ts: 0,
  exit_ts: 60,
  size_usd: size,
  realized_pnl_usd: pnl,
  features: { pool_age_hours: age, holder_count: holders },
  bands: {
    pool_age_hours: age === null ? null : age < 6 ? 'lt_6' : age < 24 ? '6_24' : '24_168',
    holder_count: holders === null ? null : holders < 500 ? 'lt_500' : '500_2000',
  },
  verdict,
  sol_return_pct: sol,
});

const P = [
  pos('A', 100, -40, 2, 300, 'BAD_ENTRY', 10),
  pos('B', 50, -10, 3, null, 'GOOD_ENTRY', -20),
  pos('C', 200, 30, 4, 1000, 'GOOD_ENTRY', 5),
  pos('D', 80, 0, 10, 400, 'UNCLEAR', null), // PnL 0 counts as a loss
  pos('E', 60, 25, null, 3000, null, 0),
  pos('F', 40, null, 1, 100, 'BAD_ENTRY', 1), // no realized PnL: outside every population
];

const young: Rule = {
  id: 'pool_age_hours_lt_6',
  feature: 'pool_age_hours',
  op: '<',
  value: 6,
  action: 'BLOCK',
  reason: 'Pool is under 6 hours old',
};
const fewHolders: Rule = {
  id: 'holder_count_lt_500',
  feature: 'holder_count',
  op: '<',
  value: 500,
  action: 'CAUTION',
  reason: 'Under 500 holders',
};

describe('backtest', () => {
  it('single rule: young pools', () => {
    // Fires on A, B, C. Losses A, B: avoided 40 + 10 = 50. Win C: missed 30. Net 20.
    // E has no pool age: does not fire, counted as no_data.
    expect(backtestRule(young, P)).toEqual({
      rule_ids: ['pool_age_hours_lt_6'],
      n: 5,
      no_data: 1,
      skipped: 3,
      skipped_losses: 2,
      skipped_wins: 1,
      losses_avoided_usd: 50,
      gains_missed_usd: 30,
      net_effect_usd: 20,
    });
  });

  it('single rule: few holders (CAUTION also skips in backtests)', () => {
    // Fires on A (300) and D (400). Avoided 40 + 0 = 40. B has no holder count: no_data.
    expect(backtestRule(fewHolders, P)).toMatchObject({
      skipped: 2,
      skipped_losses: 2,
      losses_avoided_usd: 40,
      gains_missed_usd: 0,
      net_effect_usd: 40,
      no_data: 1,
    });
  });

  it('combined: a position is skipped if any rule fires', () => {
    // A, B, C (young) plus D (few holders): 4 skipped. Losses A, B, D: avoided 50. Win C: 30.
    // E: young is NO_DATA, fewHolders NOT_FIRED -> no_data 1. B fired, so not counted as no_data.
    expect(backtestRules([young, fewHolders], P)).toEqual({
      rule_ids: ['pool_age_hours_lt_6', 'holder_count_lt_500'],
      n: 5,
      no_data: 1,
      skipped: 4,
      skipped_losses: 3,
      skipped_wins: 1,
      losses_avoided_usd: 50,
      gains_missed_usd: 30,
      net_effect_usd: 20,
    });
  });
});

describe('scoreboard', () => {
  it('matches hand-computed values', () => {
    // Actual: -40 - 10 + 30 + 0 + 25 = 5 over 5 positions (F has no PnL).
    // Follow the Judge: GOOD_ENTRY B, C: -10 + 30 = 20. Graded A-D (4), E ungraded.
    // Hold SOL: A 100*10% = 10, B 50*-20% = -10, C 200*5% = 10, E 60*0% = 0 -> 10. D missing.
    expect(scoreboard(P)).toEqual({
      population: 5,
      actual: { n: 5, pnl_usd: 5 },
      follow_the_judge: { n: 2, pnl_usd: 20, graded: 4, ungraded: 1 },
      hold_sol: { n: 4, pnl_usd: 10, missing: 1 },
    });
  });

  it('is all zeros on no positions', () => {
    expect(scoreboard([])).toEqual({
      population: 0,
      actual: { n: 0, pnl_usd: 0 },
      follow_the_judge: { n: 0, pnl_usd: 0, graded: 0, ungraded: 0 },
      hold_sol: { n: 0, pnl_usd: 0, missing: 0 },
    });
  });
});

describe('minePatterns', () => {
  it('counts n, wins, losses, win rate, avg and total per band', () => {
    const m = minePatterns(P);
    expect(m.positions_with_pnl).toBe(5);
    const lt6 = m.stats.find((s) => s.feature === 'pool_age_hours' && s.band === 'lt_6');
    // A, B, C: one win (C). Total -40 - 10 + 30 = -20, avg -20/3.
    expect(lt6).toMatchObject({ n: 3, wins: 1, losses: 2, total_pnl_usd: -20 });
    expect(lt6?.win_rate).toBeCloseTo(1 / 3, 12);
    expect(lt6?.avg_pnl_usd).toBeCloseTo(-20 / 3, 12);
    const d = m.stats.find((s) => s.feature === 'pool_age_hours' && s.band === '6_24');
    expect(d).toMatchObject({ n: 1, wins: 0, losses: 1, win_rate: 0, total_pnl_usd: 0 });
    const empty = m.stats.find((s) => s.feature === 'pool_age_hours' && s.band === 'gte_168');
    expect(empty).toMatchObject({ n: 0, win_rate: null, avg_pnl_usd: null });
    expect(m.missing.pool_age_hours).toBe(1); // E
    expect(m.missing.ret_1h_prior).toBe(5);
  });
});

describe('proposeRules', () => {
  const stat = (band: string, n: number, wins: number): PatternStat => ({
    feature: 'pool_age_hours',
    band,
    label: band,
    n,
    wins,
    losses: n - wins,
    win_rate: wins / n,
    avg_pnl_usd: -1,
    total_pnl_usd: -n,
  });

  it('needs n >= 5 and win rate <= threshold; never below 5 even if configured lower', () => {
    const stats = [stat('lt_6', 10, 2), stat('6_24', 4, 0), stat('24_168', 6, 2)];
    // 6_24 has n 4 (< 5 floor). 24_168 win rate 33% > 30%.
    const res = proposeRules(stats, { minN: 2, maxWinRate: 0.3 });
    expect(res.map((r) => r.rule.id)).toEqual(['pool_age_hours_lt_6']);
    expect(res[0]!.rule).toMatchObject({ op: '<', value: 6, action: 'BLOCK' });
    expect(res[0]!.rule.reason).toContain('2 of 10');
  });

  it('skips a low win rate band that made money in total (its backtest would be negative)', () => {
    const winners = { ...stat('lt_6', 5, 1), total_pnl_usd: 2.38 };
    expect(proposeRules([winners], { minN: 5, maxWinRate: 0.3 })).toEqual([]);
  });

  it('orders by worst win rate, then larger n', () => {
    const stats = [stat('lt_6', 5, 1), stat('6_24', 8, 0), stat('24_168', 6, 0)];
    const ids = proposeRules(stats, { minN: 5, maxWinRate: 0.3 }).map((r) => r.rule.id);
    expect(ids).toEqual([
      'pool_age_hours_between_6_24',
      'pool_age_hours_between_24_168',
      'pool_age_hours_lt_6',
    ]);
  });
});

describe('rule review', () => {
  it('flags an accepted rule whose backtest on the latest positions turns negative', () => {
    const manyHolders: Rule = {
      id: 'holder_count_gte_500',
      feature: 'holder_count',
      op: '>=',
      value: 500,
      action: 'BLOCK',
      reason: 'test rule',
    };
    // young: net +20 (see above), kept. manyHolders fires on C (win 30) and E (win 25):
    // avoided 0, missed 55, net -55, flagged.
    expect(reviewRules([young, manyHolders], P)).toEqual([
      {
        rule_id: 'pool_age_hours_lt_6',
        n: 5,
        skipped: 3,
        net_effect_usd: 20,
        flag_for_removal: false,
      },
      {
        rule_id: 'holder_count_gte_500',
        n: 5,
        skipped: 2,
        net_effect_usd: -55,
        flag_for_removal: true,
      },
    ]);
    // No positions: nothing to judge, never flagged.
    expect(reviewRules([manyHolders], [])[0]?.flag_for_removal).toBe(false);
  });
});
