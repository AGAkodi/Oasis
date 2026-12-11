import { describe, expect, it } from 'vitest';
import type { verdicts } from '../src/db/schema.js';
import { decidedBy, followReturnPct, hitRate, seqGaps } from '../src/mcp/track.js';

type Row = typeof verdicts.$inferSelect;
const row = (o: Partial<Row>): Row =>
  ({
    id: 1,
    wallet: 'w',
    seq: 0,
    token: 't',
    side: 'BUY',
    size_usd: 100,
    decision: 'PROCEED',
    confidence: 0.5,
    rulebook_version: 0,
    evidence_hash: 'h',
    entry_price_usd: 1,
    horizon_hours: 24,
    cost_assumption_pct: 1,
    committed_tx: 'c',
    committed_at: 0,
    settled_tx: 's',
    settled_at: 1,
    outcome_price_usd: 1,
    return_pct: 0,
    result: 'RIGHT',
    created_at: 0,
    check_id: null,
    record: null,
    ...o,
  }) as Row;

describe('track record helpers (hand-computed)', () => {
  it('hit rate leaves NEUTRAL out of n', () => {
    const r = hitRate([
      row({ result: 'RIGHT' }),
      row({ result: 'RIGHT' }),
      row({ result: 'WRONG' }),
      row({ result: 'NEUTRAL' }),
    ]);
    expect(r).toEqual({ n: 3, right: 2, wrong: 1, neutral: 1, hit_rate: 2 / 3 });
    expect(hitRate([]).hit_rate).toBeNull();
  });

  it('following a verdict: PROCEED takes the net return, CAUTION and BLOCK skip', () => {
    expect(followReturnPct(row({ decision: 'PROCEED', return_pct: 5 }))).toBe(4);
    expect(followReturnPct(row({ decision: 'PROCEED', side: 'SELL', return_pct: -5 }))).toBe(4);
    expect(followReturnPct(row({ decision: 'BLOCK', return_pct: 50 }))).toBe(0);
    expect(followReturnPct(row({ return_pct: null }))).toBeNull();
  });

  it('finds sequence numbers missing below the on-chain counter', () => {
    expect(seqGaps([0, 1, 3], 5)).toEqual([2, 4]);
    expect(seqGaps([0, 1, 2], 3)).toEqual([]);
    expect(seqGaps([1], null)).toEqual([0]);
  });

  it('tells who decided from the hashed record', () => {
    expect(
      decidedBy(row({ record: { rules: { results: [{ status: 'FIRED', action: 'BLOCK' }] } } })),
    ).toBe('rules');
    expect(decidedBy(row({ record: { agents: { judge: { verdict: 'PROCEED' } } } }))).toBe('judge');
    expect(decidedBy(row({ record: { agents: { note: 'no agents' } } }))).toBe('default');
  });
});
