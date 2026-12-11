/**
 * pnpm analyze <wallet>
 * Top patterns with n, proposed rules with backtests, and the scoreboard (TODO phase 5).
 * Needs `pnpm sync`, `pnpm features` and (for Follow the Judge) `pnpm grade` first.
 */
import { ATTRIBUTION, DISCLAIMER } from '@oasis/shared';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { analyzeWallet } from '../src/patterns/analyze.js';

const wallet = process.argv[2];
if (!wallet) {
  console.error('usage: pnpm analyze <wallet>');
  process.exit(2);
}
const config = loadConfig();
const { db, close } = await openDb(config.DATABASE_URL);
const usd = (v: number | null) =>
  v === null ? 'missing' : `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`;
const pct = (v: number | null) => (v === null ? 'missing' : `${Math.round(v * 100)}%`);

try {
  const a = await analyzeWallet(db, wallet, {
    minN: config.PATTERN_MIN_N,
    maxWinRate: config.PATTERN_MAX_WIN_RATE,
  });
  console.log(`\nOasis analysis of ${wallet} (public wallet)`);
  console.log(
    `Closed positions: ${a.closed_positions}, with realized PnL: ${a.mined.positions_with_pnl}\n`,
  );
  if (!a.closed_positions) {
    console.log('No closed positions. Run pnpm sync and pnpm features first.');
  } else {
    console.log('Top patterns (n >= 3, worst win rate first):');
    const top = a.mined.stats
      .filter((s) => s.n >= 3)
      .sort((x, y) => (x.win_rate ?? 1) - (y.win_rate ?? 1) || y.n - x.n)
      .slice(0, 10);
    for (const s of top) {
      console.log(
        `  ${s.label.padEnd(48)} n=${String(s.n).padStart(2)}  won ${s.wins}/${s.n} (${pct(s.win_rate)})  avg ${usd(s.avg_pnl_usd)}  total ${usd(s.total_pnl_usd)}`,
      );
    }
    const miss = Object.entries(a.mined.missing).filter(([, n]) => n > 0);
    if (miss.length) {
      console.log(
        `  Missing values (not in any band): ${miss.map(([k, n]) => `${k} ${n}`).join(', ')}`,
      );
    }

    console.log(
      `\nProposed rules (n >= ${Math.max(5, config.PATTERN_MIN_N)}, win rate <= ${pct(config.PATTERN_MAX_WIN_RATE)}):`,
    );
    if (!a.proposed.length) console.log('  none: no band meets both thresholds');
    for (const p of a.proposed) {
      const b = p.backtest;
      console.log(`  ${p.rule.action} ${p.rule.id}: ${p.rule.reason}`);
      console.log(
        `    backtest over n=${b.n}: skips ${b.skipped} (${b.skipped_losses} losses, ${b.skipped_wins} wins), losses avoided ${usd(b.losses_avoided_usd)}, gains missed ${usd(b.gains_missed_usd)}, net ${usd(b.net_effect_usd)}, no data ${b.no_data}`,
      );
    }
    if (a.accepted_backtest) {
      const b = a.accepted_backtest;
      console.log(
        `\nAll ${a.accepted.length} accepted rules together: skips ${b.skipped} of ${b.n}, net ${usd(b.net_effect_usd)}`,
      );
    }

    const s = a.scoreboard;
    console.log(`\nScoreboard over the same ${s.population} closed positions:`);
    console.log(`  Actual            ${usd(s.actual.pnl_usd).padStart(10)}  n=${s.actual.n}`);
    console.log(
      `  Follow the Judge  ${usd(s.follow_the_judge.pnl_usd).padStart(10)}  n=${s.follow_the_judge.n} taken (GOOD_ENTRY) of ${s.follow_the_judge.graded} graded, ${s.follow_the_judge.ungraded} ungraded`,
    );
    console.log(
      `  Hold SOL          ${usd(s.hold_sol.pnl_usd).padStart(10)}  n=${s.hold_sol.n}, ${s.hold_sol.missing} missing SOL price`,
    );
  }
  console.log(
    `\n${ATTRIBUTION}. ${DISCLAIMER} Backtests describe the past only; they are not a prediction or a proven edge.`,
  );
} finally {
  await close();
}
