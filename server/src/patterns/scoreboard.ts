import type { AnalyzedPosition } from './types.js';

export interface ScoreLine {
  /** Positions that count toward pnl_usd. */
  n: number;
  pnl_usd: number;
}

export interface Scoreboard {
  /** Closed positions with a realized PnL: the shared population. */
  population: number;
  actual: ScoreLine;
  /** Only positions the Judge graded GOOD_ENTRY are taken; the rest are skipped (PnL 0). */
  follow_the_judge: ScoreLine & { graded: number; ungraded: number };
  /** size_usd x SOL's return over the same hold window, summed. */
  hold_sol: ScoreLine & { missing: number };
}

/** Three numbers over the same closed positions (TODO phase 5). Pure. */
export function scoreboard(positions: AnalyzedPosition[]): Scoreboard {
  const pop = positions.filter((p) => p.realized_pnl_usd !== null);
  const pnl = (p: AnalyzedPosition) => p.realized_pnl_usd as number;
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  const graded = pop.filter((p) => p.verdict !== null);
  const good = pop.filter((p) => p.verdict === 'GOOD_ENTRY');
  const solOk = pop.filter((p) => p.sol_return_pct !== null && p.size_usd !== null);

  return {
    population: pop.length,
    actual: { n: pop.length, pnl_usd: sum(pop.map(pnl)) },
    follow_the_judge: {
      n: good.length,
      pnl_usd: sum(good.map(pnl)),
      graded: graded.length,
      ungraded: pop.length - graded.length,
    },
    hold_sol: {
      n: solOk.length,
      pnl_usd: sum(solOk.map((p) => (p.size_usd as number) * ((p.sol_return_pct as number) / 100))),
      missing: pop.length - solOk.length,
    },
  };
}
