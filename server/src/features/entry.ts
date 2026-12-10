import { bandOf, FEATURE_KEYS, type FeatureKey } from '@oasis/shared';
import type { Candle, HolderPoint } from '../coingecko/endpoints.js';
import { assertBefore } from './guard.js';

/**
 * Point-in-time entry features. Pure functions. Every function that reads candles or holder points
 * calls assertBefore on each one, so a future point throws instead of leaking. Callers select
 * closed points first with `closedCandles` / `closedHolderPoints`.
 * Percent features are in percent units (45 = +45%).
 */

export const ENDPOINTS = {
  trades: '/onchain/networks/solana/wallets/{address}/trades',
  pool: '/onchain/networks/solana/pools/{pool}',
  ohlcv: '/onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1',
  holders: '/onchain/networks/solana/tokens/{address}/holders_chart',
  info: '/onchain/networks/solana/tokens/{address}/info',
} as const;

export interface EvidenceDraft {
  key: string;
  source: 'coingecko' | 'oasis';
  endpoint: string;
  asset: string;
  field: string;
  value: number | string | null;
  /** The time the value describes (unix seconds). */
  as_of: number | null;
  retrieved_at: number;
  /** False only for current-only fields used on very recent entries (CLAUDE.md section 7). */
  point_in_time: boolean;
  note?: string;
}

export interface FeatureValue {
  value: number | string | null;
  band: string | null;
  evidence_key: string | null;
  missing_reason?: string;
}

export const ENTRY_FEATURES = [
  ...FEATURE_KEYS,
  'vol_24h_prior_usd',
  'liquidity_usd',
  'gt_score',
  'top10_pct',
  'mint_authority',
  'freeze_authority',
] as const;
export type EntryFeatureKey = (typeof ENTRY_FEATURES)[number];

/** Candles whose full interval ended at or before the entry. Drops the candle containing it. */
export function closedCandles(
  candles: Candle[],
  intervalSeconds: number,
  entryTs: number,
): Candle[] {
  return candles.filter((c) => c.ts + intervalSeconds <= entryTs).sort((a, b) => a.ts - b.ts);
}

/** Spacing of a holder series (daily for days=30, weekly for days=max). Defaults to one day. */
export function holderInterval(points: HolderPoint[]): number {
  let min = Infinity;
  points.forEach((p, i) => {
    const prev = points[i - 1];
    if (prev) min = Math.min(min, p.ts - prev.ts);
  });
  return Number.isFinite(min) && min > 0 ? min : 86_400;
}

/**
 * Holder points whose period ended by the entry. A point labelled day D at 00:00 carries the count
 * for day D (the newest point equals the live count), so it is only known at D + interval.
 */
export function closedHolderPoints(points: HolderPoint[], entryTs: number): HolderPoint[] {
  const interval = holderInterval(points);
  return points.filter((p) => p.ts + interval <= entryTs).sort((a, b) => a.ts - b.ts);
}

function assertAllClosed(candles: Candle[], intervalSeconds: number, entryTs: number): void {
  for (const c of candles) assertBefore(c.ts + intervalSeconds, entryTs, `candle opening ${c.ts}`);
}

/** Close of the latest candle that closed at or before `t`. */
function closeAt(candles: Candle[], intervalSeconds: number, t: number): Candle | null {
  let best: Candle | null = null;
  for (const c of candles) if (c.ts + intervalSeconds <= t && (!best || c.ts > best.ts)) best = c;
  return best;
}

export interface PriorMove {
  pct: number | null;
  last: Candle | null;
  base: Candle | null;
}

/**
 * Price move over `lookbackSeconds` ending at the close of the last candle before entry:
 * last.close / (close of the latest candle closed `lookbackSeconds` earlier) - 1.
 */
export function priorMove(
  candles: Candle[],
  intervalSeconds: number,
  entryTs: number,
  lookbackSeconds: number,
): PriorMove {
  assertAllClosed(candles, intervalSeconds, entryTs);
  const last = candles.at(-1) ?? null;
  if (!last) return { pct: null, last: null, base: null };
  const base = closeAt(candles, intervalSeconds, last.ts + intervalSeconds - lookbackSeconds);
  if (!base || base.close <= 0) return { pct: null, last, base: null };
  return { pct: (last.close / base.close - 1) * 100, last, base };
}

/** USD volume of closed candles in the 24 h ending at the last close before entry. */
export function volume24hPrior(
  candles: Candle[],
  intervalSeconds: number,
  entryTs: number,
): number | null {
  assertAllClosed(candles, intervalSeconds, entryTs);
  const last = candles.at(-1);
  if (!last) return null;
  const end = last.ts + intervalSeconds;
  return candles
    .filter((c) => c.ts + intervalSeconds > end - 86_400)
    .reduce((s, c) => s + c.volume_usd, 0);
}

/** The candle for the full clock hour before the entry's hour, or null if it had no trades. */
export function priorHourCandle(
  candles: Candle[],
  intervalSeconds: number,
  entryTs: number,
): Candle | null {
  assertAllClosed(candles, intervalSeconds, entryTs);
  const target = Math.floor(entryTs / 3600) * 3600 - 3600;
  return candles.find((c) => c.ts === target) ?? null;
}

export function holderCountAt(points: HolderPoint[], entryTs: number): HolderPoint | null {
  const interval = holderInterval(points);
  for (const p of points) assertBefore(p.ts + interval, entryTs, `holder point ${p.ts}`);
  return points.at(-1) ?? null;
}

export interface CurrentSnapshot {
  retrieved_at: number;
  liquidity_usd: number | null;
  gt_score: number | null;
  top10_pct: number | null;
  mint_authority: string | null;
  freeze_authority: string | null;
}

export interface EntryInputs {
  position: {
    id: string;
    token: string;
    pool_address: string;
    entry_ts: number;
    size_usd: number | null;
    entry_price_usd: number | null;
  };
  /** pool_created_at in unix seconds, or null if CoinGecko has none. */
  pool: { created_at: number | null; retrieved_at: number } | null;
  /** Already filtered with closedCandles. */
  candles: { list: Candle[]; intervalSeconds: number; retrieved_at: number } | null;
  /** Already filtered with closedHolderPoints. */
  holders: { points: HolderPoint[]; days: string; retrieved_at: number } | null;
  /** Current-only data; used only when the entry is younger than `currentOnlyMaxAgeHours`. */
  current: CurrentSnapshot | null;
  now: number;
  currentOnlyMaxAgeHours: number;
}

export interface EntryFeatures {
  features: Record<EntryFeatureKey, FeatureValue>;
  evidence: EvidenceDraft[];
}

export function computeEntryFeatures(inp: EntryInputs): EntryFeatures {
  const { position: pos } = inp;
  const entry = pos.entry_ts;
  const evidence: EvidenceDraft[] = [];
  const features = {} as Record<EntryFeatureKey, FeatureValue>;

  const ev = (d: Omit<EvidenceDraft, 'point_in_time'> & { point_in_time?: boolean }): string => {
    evidence.push({ point_in_time: true, ...d });
    return d.key;
  };
  const set = (
    k: EntryFeatureKey,
    value: number | string | null,
    key: string | null,
    missing?: string,
  ) => {
    const band =
      typeof value === 'number' && (FEATURE_KEYS as readonly string[]).includes(k)
        ? (bandOf(k as FeatureKey, value)?.id ?? null)
        : null;
    features[k] = {
      value,
      band,
      evidence_key: value === null ? null : key,
      ...(value === null && missing ? { missing_reason: missing } : {}),
    };
  };

  // Position facts from the wallet's own trades (known at entry).
  const tradesRetrieved = inp.now;
  if (pos.size_usd !== null) {
    ev({
      key: 'size_usd',
      source: 'coingecko',
      endpoint: ENDPOINTS.trades,
      asset: pos.token,
      field: 'position_size_usd',
      value: pos.size_usd,
      as_of: entry,
      retrieved_at: tradesRetrieved,
    });
  }
  if (pos.entry_price_usd !== null) {
    ev({
      key: 'entry_price_usd',
      source: 'coingecko',
      endpoint: ENDPOINTS.trades,
      asset: pos.token,
      field: 'entry_price_usd',
      value: pos.entry_price_usd,
      as_of: entry,
      retrieved_at: tradesRetrieved,
    });
  }

  // pool_age_hours
  if (!inp.pool || inp.pool.created_at === null) {
    set('pool_age_hours', null, null, 'pool creation time not available');
  } else if (inp.pool.created_at > entry) {
    set('pool_age_hours', null, null, 'pool creation time is after the entry (data inconsistency)');
  } else {
    const created = inp.pool.created_at;
    ev({
      key: 'pool_created_at',
      source: 'coingecko',
      endpoint: ENDPOINTS.pool,
      asset: pos.pool_address,
      field: 'pool_created_at',
      value: new Date(created * 1000).toISOString(),
      as_of: created,
      retrieved_at: inp.pool.retrieved_at,
    });
    const age = (entry - created) / 3600;
    set(
      'pool_age_hours',
      age,
      ev({
        key: 'pool_age_hours',
        source: 'oasis',
        endpoint: ENDPOINTS.pool,
        asset: pos.pool_address,
        field: 'pool_age_hours',
        value: age,
        as_of: entry,
        retrieved_at: inp.pool.retrieved_at,
        note: '(entry_ts - pool_created_at) / 3600',
      }),
    );
  }

  // Candle features
  const c = inp.candles;
  if (!c || c.list.length === 0) {
    for (const k of [
      'ret_1h_prior',
      'ret_24h_prior',
      'vol_24h_prior_usd',
      'size_vs_hourly_vol',
    ] as const) {
      set(k, null, null, 'no closed hourly candles before entry');
    }
  } else {
    const iv = c.intervalSeconds;
    const r1 = priorMove(c.list, iv, entry, 3600);
    const r24 = priorMove(c.list, iv, entry, 86_400);
    if (r1.last) {
      ev({
        key: 'last_close_usd',
        source: 'coingecko',
        endpoint: ENDPOINTS.ohlcv,
        asset: pos.pool_address,
        field: 'close_usd',
        value: r1.last.close,
        as_of: r1.last.ts + iv,
        retrieved_at: c.retrieved_at,
        note: 'close of the last hourly candle that ended before entry',
      });
    }
    for (const [k, mv, label] of [
      ['ret_1h_prior', r1, '1h'],
      ['ret_24h_prior', r24, '24h'],
    ] as const) {
      if (mv.pct === null || !mv.base) {
        set(k, null, null, `no candle ${label} before the last close`);
        continue;
      }
      ev({
        key: `close_${label}_before_usd`,
        source: 'coingecko',
        endpoint: ENDPOINTS.ohlcv,
        asset: pos.pool_address,
        field: 'close_usd',
        value: mv.base.close,
        as_of: mv.base.ts + iv,
        retrieved_at: c.retrieved_at,
      });
      set(
        k,
        mv.pct,
        ev({
          key: k,
          source: 'oasis',
          endpoint: ENDPOINTS.ohlcv,
          asset: pos.pool_address,
          field: k,
          value: mv.pct,
          as_of: (mv.last as Candle).ts + iv,
          retrieved_at: c.retrieved_at,
          note: `percent; last_close / close_${label}_before - 1`,
        }),
      );
    }
    const v24 = volume24hPrior(c.list, iv, entry);
    set(
      'vol_24h_prior_usd',
      v24,
      v24 === null
        ? null
        : ev({
            key: 'vol_24h_prior_usd',
            source: 'oasis',
            endpoint: ENDPOINTS.ohlcv,
            asset: pos.pool_address,
            field: 'vol_24h_prior_usd',
            value: v24,
            as_of: (r1.last as Candle).ts + iv,
            retrieved_at: c.retrieved_at,
            note: 'sum of hourly volume, 24 h ending at the last close before entry',
          }),
      'no candles',
    );

    const ph = priorHourCandle(c.list, iv, entry);
    if (!ph) {
      set('size_vs_hourly_vol', null, null, 'no trades in the clock hour before entry');
    } else if (pos.size_usd === null || ph.volume_usd <= 0) {
      set(
        'size_vs_hourly_vol',
        null,
        null,
        pos.size_usd === null ? 'position size missing' : 'prior hour volume is zero',
      );
    } else {
      ev({
        key: 'prior_hour_volume_usd',
        source: 'coingecko',
        endpoint: ENDPOINTS.ohlcv,
        asset: pos.pool_address,
        field: 'volume_usd',
        value: ph.volume_usd,
        as_of: ph.ts + iv,
        retrieved_at: c.retrieved_at,
      });
      const ratio = (pos.size_usd / ph.volume_usd) * 100;
      set(
        'size_vs_hourly_vol',
        ratio,
        ev({
          key: 'size_vs_hourly_vol',
          source: 'oasis',
          endpoint: ENDPOINTS.ohlcv,
          asset: pos.pool_address,
          field: 'size_vs_hourly_vol',
          value: ratio,
          as_of: ph.ts + iv,
          retrieved_at: c.retrieved_at,
          note: 'percent; size_usd / prior_hour_volume_usd',
        }),
      );
    }
  }

  // holder_count
  const h = inp.holders;
  const hp = h && h.points.length ? holderCountAt(h.points, entry) : null;
  if (!h || !hp) {
    set('holder_count', null, null, 'no holder count recorded for a period ending before entry');
  } else {
    set(
      'holder_count',
      hp.holder_count,
      ev({
        key: 'holder_count',
        source: 'coingecko',
        endpoint: `${ENDPOINTS.holders}?days=${h.days}`,
        asset: pos.token,
        field: 'holder_count',
        value: hp.holder_count,
        as_of: hp.ts,
        retrieved_at: h.retrieved_at,
        note: `point labelled ${new Date(hp.ts * 1000).toISOString().slice(0, 10)}, period ended before entry`,
      }),
    );
  }

  // Current-only fields: only for entries younger than the limit (CLAUDE.md section 7).
  const ageHours = (inp.now - entry) / 3600;
  const cur = inp.current;
  const currentKeys = [
    'liquidity_usd',
    'gt_score',
    'top10_pct',
    'mint_authority',
    'freeze_authority',
  ] as const;
  if (!cur || ageHours > inp.currentOnlyMaxAgeHours) {
    for (const k of currentKeys) {
      set(
        k,
        null,
        null,
        ageHours > inp.currentOnlyMaxAgeHours
          ? `current-only data, entry is ${ageHours.toFixed(1)} h old (limit ${inp.currentOnlyMaxAgeHours} h)`
          : 'not fetched',
      );
    }
  } else {
    for (const k of currentKeys) {
      const value = cur[k];
      const endpoint = k === 'liquidity_usd' ? ENDPOINTS.pool : ENDPOINTS.info;
      set(
        k,
        value,
        value === null
          ? null
          : ev({
              key: k,
              source: 'coingecko',
              endpoint,
              asset: k === 'liquidity_usd' ? pos.pool_address : pos.token,
              field: k,
              value,
              as_of: cur.retrieved_at,
              retrieved_at: cur.retrieved_at,
              point_in_time: false,
              note: 'current snapshot, not point-in-time; allowed for entries under the age limit',
            }),
        'not reported by CoinGecko',
      );
    }
  }

  return { features, evidence };
}
