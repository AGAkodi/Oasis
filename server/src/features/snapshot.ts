import { and, eq, inArray } from 'drizzle-orm';
import type { CoinGeckoClient } from '../coingecko/client.js';
import {
  getHoldersChart,
  getPool,
  getPoolOhlcv,
  getSolPriceRange,
  getTokenInfo,
  type HolderPoint,
} from '../coingecko/endpoints.js';
import type { Db } from '../db/index.js';
import { evidence, outcomes, positions, snapshots } from '../db/schema.js';
import type { Logger } from '../log.js';
import { silentLogger } from '../log.js';
import {
  closedCandles,
  closedHolderPoints,
  computeEntryFeatures,
  type CurrentSnapshot,
  type EntryFeatureKey,
  type FeatureValue,
} from './entry.js';
import { computeOutcome, outcomeResolution } from './outcome.js';

export const CURRENT_ONLY_MAX_AGE_HOURS = 6;
const HOURLY_LOOKBACK = 48;

export interface StoredFeature extends Omit<FeatureValue, 'evidence_key'> {
  /** Evidence id as agents see it, e.g. `e12`. */
  evidence_id: string | null;
}

export interface SnapshotResult {
  position_id: string;
  features: Record<EntryFeatureKey, StoredFeature>;
  evidence_count: number;
  outcome: ReturnType<typeof computeOutcome> | null;
  errors: string[];
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Build entry snapshots (point-in-time features + evidence) and outcome metrics for a wallet's
 * closed positions. API failures leave the affected features null with a reason; nothing is filled.
 */
export async function snapshotPositions(
  db: Db,
  cg: CoinGeckoClient,
  wallet: string,
  opts: { now?: number; log?: Logger; positionIds?: string[] } = {},
): Promise<SnapshotResult[]> {
  const log = opts.log ?? silentLogger;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  let rows = await db
    .select()
    .from(positions)
    .where(and(eq(positions.wallet, wallet), eq(positions.status, 'CLOSED')));
  if (opts.positionIds) rows = rows.filter((r) => opts.positionIds?.includes(r.id));

  // Per-pool and per-token data fetched once.
  const poolCreated = new Map<
    string,
    { created_at: number | null; retrieved_at: number } | Error
  >();
  const holderSeries = new Map<string, HolderPoint[] | Error>();
  const results: SnapshotResult[] = [];

  for (const p of rows) {
    const errors: string[] = [];

    if (!poolCreated.has(p.pool_address)) {
      try {
        const pool = await getPool(cg, p.pool_address);
        const created = pool.attributes.pool_created_at;
        poolCreated.set(p.pool_address, {
          created_at: created ? Math.floor(Date.parse(created) / 1000) : null,
          retrieved_at: Math.floor(Date.now() / 1000),
        });
      } catch (e) {
        poolCreated.set(p.pool_address, e as Error);
      }
    }
    const pc = poolCreated.get(p.pool_address);
    if (pc instanceof Error) errors.push(`pool: ${errMsg(pc)}`);

    let candles: {
      list: Awaited<ReturnType<typeof getPoolOhlcv>>['candles'];
      intervalSeconds: number;
      retrieved_at: number;
    } | null = null;
    try {
      const o = await getPoolOhlcv(
        cg,
        p.pool_address,
        'hour',
        1,
        p.entry_ts,
        HOURLY_LOOKBACK,
        p.token,
      );
      candles = {
        list: closedCandles(o.candles, o.intervalSeconds, p.entry_ts),
        intervalSeconds: o.intervalSeconds,
        retrieved_at: Math.floor(Date.now() / 1000),
      };
    } catch (e) {
      errors.push(`ohlcv: ${errMsg(e)}`);
    }

    // days=30 is daily; days=max is weekly. Use 30 when it reaches back to the entry.
    const days: '30' | 'max' = now - p.entry_ts <= 29 * 86_400 ? '30' : 'max';
    const hkey = `${p.token}:${days}`;
    if (!holderSeries.has(hkey)) {
      try {
        holderSeries.set(hkey, await getHoldersChart(cg, p.token, days));
      } catch (e) {
        holderSeries.set(hkey, e as Error);
      }
    }
    const hs = holderSeries.get(hkey);
    if (hs instanceof Error) errors.push(`holders_chart: ${errMsg(hs)}`);

    let current: CurrentSnapshot | null = null;
    if ((now - p.entry_ts) / 3600 <= CURRENT_ONLY_MAX_AGE_HOURS) {
      try {
        const [pool, info] = await Promise.all([
          getPool(cg, p.pool_address),
          getTokenInfo(cg, p.token),
        ]);
        const n = (s: string | null | undefined) => (s == null ? null : Number(s));
        current = {
          retrieved_at: Math.floor(Date.now() / 1000),
          liquidity_usd: n(pool.attributes.reserve_in_usd),
          gt_score: info.gt_score,
          top10_pct: n(info.holders?.distribution_percentage?.top_10),
          mint_authority: info.mint_authority,
          freeze_authority: info.freeze_authority,
        };
      } catch (e) {
        errors.push(`current: ${errMsg(e)}`);
      }
    }

    const built = computeEntryFeatures({
      position: {
        id: p.id,
        token: p.token,
        pool_address: p.pool_address,
        entry_ts: p.entry_ts,
        size_usd: p.size_usd,
        entry_price_usd: p.entry_price_usd,
      },
      pool: pc instanceof Error || !pc ? null : pc,
      candles,
      holders:
        hs instanceof Error || !hs
          ? null
          : {
              points: closedHolderPoints(hs, p.entry_ts),
              days,
              retrieved_at: Math.floor(Date.now() / 1000),
            },
      current,
      now,
      currentOnlyMaxAgeHours: CURRENT_ONLY_MAX_AGE_HOURS,
    });

    // Outcome (scoring only).
    let outcome: SnapshotResult['outcome'] = null;
    if (p.exit_ts !== null) {
      try {
        const res = outcomeResolution(p.exit_ts - p.entry_ts);
        const limit = Math.min(1000, Math.ceil((p.exit_ts - p.entry_ts) / res.interval) + 2);
        const oc = await getPoolOhlcv(
          cg,
          p.pool_address,
          res.timeframe,
          res.aggregate,
          p.exit_ts,
          limit,
          p.token,
        );
        const sol = await getSolPriceRange(cg, p.entry_ts - 7200, Math.min(p.exit_ts + 7200, now));
        outcome = computeOutcome({
          entry_ts: p.entry_ts,
          exit_ts: p.exit_ts,
          entry_price_usd: p.entry_price_usd,
          exit_price_usd: p.exit_price_usd,
          candles: { list: oc.candles, intervalSeconds: oc.intervalSeconds },
          sol,
        });
      } catch (e) {
        errors.push(`outcome: ${errMsg(e)}`);
      }
    }

    // Store: evidence rows (ids e{n}), entry snapshot, outcome.
    const stored = await db.transaction(async (tx) => {
      await tx.delete(evidence).where(eq(evidence.position_id, p.id));
      const keyToId = new Map<string, string>();
      if (built.evidence.length) {
        const inserted = await tx
          .insert(evidence)
          .values(
            built.evidence.map((d) => ({
              position_id: p.id,
              source: d.source,
              endpoint: d.endpoint,
              asset: d.asset,
              field: d.field,
              value: d.value,
              point_in_time: d.point_in_time,
              note: d.note ?? null,
              as_of: d.as_of,
              retrieved_at: d.retrieved_at,
            })),
          )
          .returning({ id: evidence.id });
        built.evidence.forEach((d, i) => {
          const row = inserted[i];
          if (row) keyToId.set(d.key, `e${row.id}`);
        });
      }
      const features = Object.fromEntries(
        Object.entries(built.features).map(([k, f]) => [
          k,
          {
            value: f.value,
            band: f.band,
            evidence_id: f.evidence_key ? (keyToId.get(f.evidence_key) ?? null) : null,
            ...(f.missing_reason ? { missing_reason: f.missing_reason } : {}),
          },
        ]),
      ) as Record<EntryFeatureKey, StoredFeature>;
      await tx
        .insert(snapshots)
        .values({ position_id: p.id, kind: 'ENTRY', ts: p.entry_ts, features })
        .onConflictDoUpdate({
          target: [snapshots.position_id, snapshots.kind],
          set: { ts: p.entry_ts, features },
        });
      if (outcome) {
        await tx
          .insert(outcomes)
          .values({ position_id: p.id, metrics: outcome, computed_at: now })
          .onConflictDoUpdate({
            target: outcomes.position_id,
            set: { metrics: outcome, computed_at: now },
          });
      }
      return features;
    });

    if (errors.length) log.warn('snapshot partial', { position_id: p.id, errors });
    results.push({
      position_id: p.id,
      features: stored,
      evidence_count: built.evidence.length,
      outcome,
      errors,
    });
  }
  return results;
}

/** Evidence rows for positions, as agents will see them (`e12` ids). Never includes outcomes. */
export async function loadEvidence(db: Db, positionIds: string[]) {
  if (!positionIds.length) return [];
  const rows = await db.select().from(evidence).where(inArray(evidence.position_id, positionIds));
  return rows.map((r) => ({ ...r, eid: `e${r.id}` }));
}
