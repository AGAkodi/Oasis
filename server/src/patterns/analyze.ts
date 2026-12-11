import { FEATURE_KEYS, type FeatureKey, type FeatureValues, type Rule } from '@oasis/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { outcomes, positions, rules, snapshots } from '../db/schema.js';
import { latestGrades } from '../agents/grade.js';
import type { StoredFeature } from '../features/snapshot.js';
import { backtestRule, backtestRules, type Backtest } from './backtest.js';
import { minePatterns, storePatterns, type MineResult } from './mine.js';
import { proposeRules, type ProposeOptions, type ProposedRule } from './propose.js';
import { scoreboard, type Scoreboard } from './scoreboard.js';
import type { AnalyzedPosition } from './types.js';

/**
 * Closed positions joined with their entry snapshot, latest grade and outcome. With
 * `maxPositions`, only the most recent N closed positions (by entry).
 */
export async function loadAnalyzed(
  db: Db,
  wallet: string,
  opts: { maxPositions?: number } = {},
): Promise<AnalyzedPosition[]> {
  let pos = await db
    .select()
    .from(positions)
    .where(and(eq(positions.wallet, wallet), eq(positions.status, 'CLOSED')));
  if (opts.maxPositions !== undefined) {
    pos = pos.sort((a, b) => b.entry_ts - a.entry_ts).slice(0, opts.maxPositions);
  }
  if (!pos.length) return [];
  const ids = pos.map((p) => p.id);
  const snaps = await db
    .select()
    .from(snapshots)
    .where(and(inArray(snapshots.position_id, ids), eq(snapshots.kind, 'ENTRY')));
  const outs = await db.select().from(outcomes).where(inArray(outcomes.position_id, ids));
  const grades = await latestGrades(db, ids);
  const snapBy = new Map(
    snaps.map((s) => [s.position_id, s.features as Record<string, StoredFeature>]),
  );
  const outBy = new Map(
    outs.map((o) => [o.position_id, o.metrics as { sol_return_pct?: number | null }]),
  );

  return pos
    .sort((a, b) => a.entry_ts - b.entry_ts)
    .map((p) => {
      const f = snapBy.get(p.id) ?? {};
      const features: FeatureValues = {};
      const bands: Partial<Record<FeatureKey, string | null>> = {};
      for (const k of FEATURE_KEYS) {
        const v = f[k]?.value;
        features[k] = typeof v === 'number' ? v : null;
        bands[k] = f[k]?.band ?? null;
      }
      const judge = grades.get(p.id)?.judge as { verdict?: string } | null | undefined;
      return {
        id: p.id,
        token: p.token,
        entry_ts: p.entry_ts,
        exit_ts: p.exit_ts,
        size_usd: p.size_usd,
        realized_pnl_usd: p.realized_pnl_usd,
        features,
        bands,
        verdict: judge?.verdict ?? null,
        sol_return_pct: outBy.get(p.id)?.sol_return_pct ?? null,
      };
    });
}

export interface ProposedWithBacktest extends ProposedRule {
  backtest: Backtest;
}

export interface WalletAnalysis {
  wallet: string;
  closed_positions: number;
  mined: MineResult;
  proposed: ProposedWithBacktest[];
  accepted: Rule[];
  /** Combined effect of all accepted rules together; null when none are accepted. */
  accepted_backtest: Backtest | null;
  scoreboard: Scoreboard;
}

/**
 * Mine patterns, propose rules with backtests, and build the scoreboard. Stores pattern rows and
 * PROPOSED rule rows. Rules already ACCEPTED or REMOVED by the trader are left alone.
 */
export async function analyzeWallet(
  db: Db,
  wallet: string,
  opts: ProposeOptions & { maxPositions?: number },
  now = Math.floor(Date.now() / 1000),
): Promise<WalletAnalysis> {
  const analyzed = await loadAnalyzed(db, wallet, { maxPositions: opts.maxPositions });
  const mined = minePatterns(analyzed);
  await storePatterns(db, wallet, mined.stats, now);

  const proposed = proposeRules(mined.stats, opts).map((p) => ({
    ...p,
    backtest: backtestRule(p.rule, analyzed),
  }));

  const existing = await db.select().from(rules).where(eq(rules.wallet, wallet));
  const decided = new Set(existing.filter((r) => r.status !== 'PROPOSED').map((r) => r.id));
  // Refresh proposals: drop stale PROPOSED rows, insert current ones.
  await db.delete(rules).where(and(eq(rules.wallet, wallet), eq(rules.status, 'PROPOSED')));
  const fresh = proposed.filter((p) => !decided.has(`${wallet}:${p.rule.id}`));
  if (fresh.length) {
    await db.insert(rules).values(
      fresh.map((p) => ({
        id: `${wallet}:${p.rule.id}`,
        wallet,
        rule: p.rule,
        status: 'PROPOSED' as const,
        backtest: p.backtest,
        created_at: now,
      })),
    );
  }

  const accepted = existing.filter((r) => r.status === 'ACCEPTED').map((r) => r.rule as Rule);
  return {
    wallet,
    closed_positions: analyzed.length,
    mined,
    proposed,
    accepted,
    accepted_backtest: accepted.length ? backtestRules(accepted, analyzed) : null,
    scoreboard: scoreboard(analyzed),
  };
}
