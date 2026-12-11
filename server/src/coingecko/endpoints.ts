import { SOLANA_NETWORK_ID } from '@oasis/shared';
import type { CachePolicy } from './cache.js';
import type { CoinGeckoClient } from './client.js';
import {
  holdersChartSchema,
  marketChartRangeSchema,
  ohlcvSchema,
  poolSchema,
  tokenPoolsSchema,
  tokenInfoSchema,
  tokenPriceSchema,
  topHoldersSchema,
  topTradersSchema,
  walletPnlSchema,
  walletTradesPageSchema,
  type CandleTuple,
  type WalletPnlToken,
  type WalletTrade,
} from './schemas.js';

const NET = SOLANA_NETWORK_ID;
const DAY_S = 86_400;
const MAX_WINDOW_DAYS = 30;

const enc = encodeURIComponent;
const nowS = () => Math.floor(Date.now() / 1000);

/** Live data: short TTL so repeated dev runs don't hammer the API. */
const LIVE_TTL: CachePolicy = { ttlSeconds: 600 };

/** `YYYY-MM-DDTHH:MM` in UTC, the format the wallet trades endpoint recommends. */
export function isoMinute(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 16);
}

export interface Window {
  from: number;
  to: number;
}

/**
 * Split [from, to] (unix seconds) into consecutive windows of at most `maxDays`. Both ends are floored
 * to the minute: the API rejects a `to` in the future, so `to` is never rounded up. Adjacent windows
 * share their boundary minute; callers dedupe by trade id.
 */
export function splitWindows(from: number, to: number, maxDays = MAX_WINDOW_DAYS): Window[] {
  if (!(Math.floor(to / 60) > Math.floor(from / 60)))
    throw new Error(`splitWindows: to (${to}) must be after from (${from})`);
  const start = Math.floor(from / 60) * 60;
  const end = Math.floor(to / 60) * 60;
  const span = maxDays * DAY_S;
  const out: Window[] = [];
  for (let s = start; s < end; s += span) out.push({ from: s, to: Math.min(s + span, end) });
  return out;
}

export interface WalletTradesResult {
  trades: WalletTrade[];
  windows: number;
  pages: number;
  /** Set when maxPages stopped the fetch: trades are complete only from this time (unix s) on. */
  complete_from: number | null;
}

/** Page cap per sync: 20 pages of 300, so at most 6,000 swaps (and 20 calls) per wallet. */
export const MAX_TRADE_PAGES = 20;

/**
 * All swaps of a wallet in [from, to], across 30-day windows and cursor pages. Anomalous trades
 * are included (`include_anomalous=true`) so callers can exclude and count them. Sorted oldest
 * first, deduped by trade id.
 *
 * Windows are fetched newest first and pages come newest first, so when `maxPages` stops the fetch
 * (bot-like wallets make thousands of swaps a day) the result is the most recent swaps, and
 * `complete_from` says from when on they are complete.
 */
export async function getWalletTrades(
  client: CoinGeckoClient,
  address: string,
  from: number,
  to: number,
  cursor?: string,
  maxPages = MAX_TRADE_PAGES,
): Promise<WalletTradesResult> {
  const byId = new Map<string, WalletTrade>();
  const windows = splitWindows(from, to);
  let pages = 0;
  let completeFrom: number | null = null;
  const newestFirst = [...windows].reverse();
  outer: for (const [i, w] of newestFirst.entries()) {
    // A window that ended over an hour ago can no longer gain trades.
    const policy: CachePolicy = w.to < nowS() - 3600 ? 'permanent' : { ttlSeconds: 300 };
    let next: string | undefined = i === 0 ? cursor : undefined;
    do {
      const page = await client.get(
        `/onchain/networks/${NET}/wallets/${enc(address)}/trades`,
        {
          from: isoMinute(w.from),
          to: isoMinute(w.to),
          per_page: 300,
          include_anomalous: true,
          cursor: next,
        },
        walletTradesPageSchema,
        { cache: policy },
      );
      pages++;
      for (const t of page.data) byId.set(t.id, t);
      next = page.meta?.next_cursor ?? undefined;
      if (next && pages >= maxPages) {
        // Everything at or after the oldest fetched trade is complete; older trades are not fetched.
        const ts = page.data.map((t) => Date.parse(t.attributes.block_timestamp) / 1000);
        completeFrom = ts.length ? Math.ceil(Math.min(...ts)) : w.to;
        break outer;
      }
    } while (next);
  }
  const trades = [...byId.values()].sort(
    (a, b) =>
      Date.parse(a.attributes.block_timestamp) - Date.parse(b.attributes.block_timestamp) ||
      a.id.localeCompare(b.id),
  );
  // Drop the partial oldest second so every returned trade is inside the complete span.
  const kept =
    completeFrom === null
      ? trades
      : trades.filter((t) => Date.parse(t.attributes.block_timestamp) / 1000 >= completeFrom);
  return { trades: kept, windows: windows.length, pages, complete_from: completeFrom };
}

export interface WalletPnlResult {
  total_realized_pnl_usd: string | null;
  total_unrealized_pnl_usd: string | null;
  total_tokens: number;
  tokens: WalletPnlToken[];
}

/** Per-token PnL for Solana, all pages. Used only to cross-check Oasis's own PnL. */
export async function getWalletPnl(
  client: CoinGeckoClient,
  address: string,
): Promise<WalletPnlResult> {
  const tokens: WalletPnlToken[] = [];
  let first: WalletPnlResult | undefined;
  for (let page = 1; page <= 20; page++) {
    const res = await client.get(
      `/onchain/wallets/${enc(address)}/pnl`,
      { networks: NET, per_page: 300, page },
      walletPnlSchema,
      { cache: LIVE_TTL },
    );
    const a = res.data.attributes;
    first ??= {
      total_realized_pnl_usd: a.total_realized_pnl_usd,
      total_unrealized_pnl_usd: a.total_unrealized_pnl_usd,
      total_tokens: a.total_tokens,
      tokens,
    };
    tokens.push(...a.token_stats);
    if (a.token_stats.length < 300 || tokens.length >= a.total_tokens) break;
  }
  if (!first) throw new Error('getWalletPnl: no pages fetched');
  return first;
}

export type OhlcvTimeframe = 'day' | 'hour' | 'minute';
const AGGREGATES: Record<OhlcvTimeframe, readonly number[]> = {
  day: [1],
  hour: [1, 4, 12],
  minute: [1, 5, 15],
};
const TIMEFRAME_S: Record<OhlcvTimeframe, number> = { day: DAY_S, hour: 3600, minute: 60 };

export interface Candle {
  /** Candle open time, unix seconds. The candle covers [ts, ts + intervalSeconds). */
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume_usd: number;
}

export interface OhlcvResult {
  candles: Candle[];
  intervalSeconds: number;
  base: string | null;
  quote: string | null;
}

/**
 * Pool candles up to and including the candle that contains `beforeTimestamp`. NOTE: per the
 * docs that last candle covers its full interval and may contain trades after `beforeTimestamp`.
 * Point-in-time callers must drop candles with `ts + intervalSeconds > cutoff` (phase 3).
 * Candles are returned oldest first.
 */
export async function getPoolOhlcv(
  client: CoinGeckoClient,
  pool: string,
  timeframe: OhlcvTimeframe,
  aggregate: number,
  beforeTimestamp: number,
  limit: number,
  token: 'base' | 'quote' | string = 'base',
): Promise<OhlcvResult> {
  if (!AGGREGATES[timeframe].includes(aggregate)) {
    throw new Error(`getPoolOhlcv: aggregate ${aggregate} not valid for ${timeframe}`);
  }
  if (limit < 1 || limit > 1000) throw new Error('getPoolOhlcv: limit must be 1..1000');
  const intervalSeconds = TIMEFRAME_S[timeframe] * aggregate;
  // Closed history never changes; a window ending near now may still be filling in.
  const closed = beforeTimestamp + intervalSeconds < nowS() - 3600;
  const res = await client.get(
    `/onchain/networks/${NET}/pools/${enc(pool)}/ohlcv/${timeframe}`,
    { aggregate, before_timestamp: Math.floor(beforeTimestamp), limit, currency: 'usd', token },
    ohlcvSchema,
    { cache: closed ? 'permanent' : { ttlSeconds: 60 } },
  );
  const candles = res.data.attributes.ohlcv_list
    .map(([ts, open, high, low, close, volume_usd]: CandleTuple) => ({
      ts,
      open,
      high,
      low,
      close,
      volume_usd,
    }))
    .sort((a, b) => a.ts - b.ts);
  return {
    candles,
    intervalSeconds,
    base: res.meta?.base.address ?? null,
    quote: res.meta?.quote.address ?? null,
  };
}

export async function getPool(client: CoinGeckoClient, pool: string) {
  const res = await client.get(`/onchain/networks/${NET}/pools/${enc(pool)}`, {}, poolSchema, {
    cache: LIVE_TTL,
  });
  return res.data;
}

/** Top pools for a token (CoinGecko order); the first is used as the token's main pool. */
export async function getTokenPools(client: CoinGeckoClient, token: string) {
  const res = await client.get(
    `/onchain/networks/${NET}/tokens/${enc(token)}/pools`,
    {},
    tokenPoolsSchema,
    {
      cache: LIVE_TTL,
    },
  );
  return res.data;
}

export async function getTokenInfo(client: CoinGeckoClient, token: string) {
  const res = await client.get(
    `/onchain/networks/${NET}/tokens/${enc(token)}/info`,
    {},
    tokenInfoSchema,
    {
      cache: LIVE_TTL,
    },
  );
  return res.data.attributes;
}

export interface HolderPoint {
  ts: number;
  holder_count: number;
}

/** Holder count history, oldest first. Daily resolution. Beta endpoint. */
export async function getHoldersChart(
  client: CoinGeckoClient,
  token: string,
  days: '7' | '30' | 'max',
): Promise<HolderPoint[]> {
  const res = await client.get(
    `/onchain/networks/${NET}/tokens/${enc(token)}/holders_chart`,
    { days },
    holdersChartSchema,
    { cache: { ttlSeconds: 3600 } },
  );
  return res.data.attributes.token_holders_list
    .map(([iso, holder_count]) => ({ ts: Math.floor(Date.parse(iso) / 1000), holder_count }))
    .sort((a, b) => a.ts - b.ts);
}

export async function getTopHolders(client: CoinGeckoClient, token: string) {
  const res = await client.get(
    `/onchain/networks/${NET}/tokens/${enc(token)}/top_holders`,
    {},
    topHoldersSchema,
    { cache: LIVE_TTL },
  );
  return res.data.attributes;
}

export interface TokenPrice {
  price_usd: number | null;
  total_reserve_usd: number | null;
}

/** Live prices, never cached (used in check_trade and settlement). Up to 100 per call. */
export async function getTokenPrices(
  client: CoinGeckoClient,
  tokens: string[],
): Promise<Record<string, TokenPrice>> {
  const out: Record<string, TokenPrice> = {};
  const unique = [...new Set(tokens)];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const res = await client.get(
      `/onchain/simple/networks/${NET}/token_price/${chunk.map(enc).join(',')}`,
      { include_total_reserve_in_usd: true },
      tokenPriceSchema,
      { cache: 'none' },
    );
    const a = res.data.attributes;
    for (const t of chunk) {
      const p = a.token_prices[t];
      const r = a.total_reserve_in_usd?.[t];
      out[t] = {
        price_usd: p == null ? null : Number(p),
        total_reserve_usd: r == null ? null : Number(r),
      };
    }
  }
  return out;
}

export interface PricePoint {
  ts: number;
  price_usd: number;
}

/** SOL/USD history in [from, to] (unix seconds), oldest first. */
export async function getSolPriceRange(
  client: CoinGeckoClient,
  from: number,
  to: number,
): Promise<PricePoint[]> {
  const res = await client.get(
    '/coins/solana/market_chart/range',
    { vs_currency: 'usd', from: Math.floor(from), to: Math.ceil(to) },
    marketChartRangeSchema,
    { cache: to < nowS() - 3600 ? 'permanent' : { ttlSeconds: 300 } },
  );
  return res.prices
    .map(([ms, price_usd]) => ({ ts: Math.floor(ms / 1000), price_usd }))
    .sort((a, b) => a.ts - b.ts);
}

/** Top traders of a token. Used only to find the public demo wallet. */
export async function getTopTraders(
  client: CoinGeckoClient,
  token: string,
  sort = 'realized_pnl_usd_desc',
) {
  const res = await client.get(
    `/onchain/networks/${NET}/tokens/${enc(token)}/top_traders`,
    { sort, include_address_label: true },
    topTradersSchema,
    { cache: LIVE_TTL },
  );
  return res.data.attributes.traders;
}
