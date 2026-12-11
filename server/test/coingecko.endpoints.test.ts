import { describe, expect, it } from 'vitest';
import { CoinGeckoClient } from '../src/coingecko/client.js';
import {
  getHoldersChart,
  getPoolOhlcv,
  getWalletTrades,
  splitWindows,
} from '../src/coingecko/endpoints.js';
import { TokenBucket } from '../src/coingecko/limiter.js';
import { fakeClock, fixture, jsonResponse } from './helpers.js';

const DAY = 86_400;

function clientFor(handler: (url: URL) => unknown) {
  const clock = fakeClock();
  const urls: URL[] = [];
  const client = new CoinGeckoClient({
    apiKey: 'test-key',
    clock,
    limiter: new TokenBucket(400, 40, clock),
    fetchImpl: (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      urls.push(url);
      return jsonResponse(handler(url));
    }) as unknown as typeof fetch,
  });
  return { client, urls };
}

describe('splitWindows', () => {
  it('splits 90 days into three 30-day windows', () => {
    const from = 1_790_000_000 - (1_790_000_000 % 60);
    const w = splitWindows(from, from + 90 * DAY);
    expect(w).toHaveLength(3);
    expect(w[0]).toEqual({ from, to: from + 30 * DAY });
    expect(w[2]!.to).toBe(from + 90 * DAY);
  });

  it('never rounds `to` up (the API rejects future timestamps)', () => {
    const w = splitWindows(1000, 90 * DAY + 1059);
    expect(w.at(-1)!.to).toBe(90 * DAY + 1020);
    for (const x of w) expect(x.to - x.from).toBeLessThanOrEqual(30 * DAY);
  });

  it('handles a window shorter than 30 days and rejects empty ranges', () => {
    expect(splitWindows(0, 7 * DAY)).toEqual([{ from: 0, to: 7 * DAY }]);
    expect(() => splitWindows(100, 100)).toThrow();
  });
});

describe('getWalletTrades', () => {
  const page = fixture('day0/wallet_trades_w2_p0.json') as { data: { id: string }[] };

  it('follows cursors, dedupes by id, sorts oldest first, and asks for anomalous trades', async () => {
    const half = Math.ceil(page.data.length / 2);
    const { client, urls } = clientFor((url) => {
      if (!url.searchParams.get('cursor'))
        return { data: page.data.slice(0, half), meta: { next_cursor: 'c1' } };
      // second page overlaps by one trade
      return { data: page.data.slice(half - 1), meta: { next_cursor: null } };
    });
    const now = Math.floor(Date.now() / 1000);
    const res = await getWalletTrades(client, 'W', now - 10 * DAY, now);
    expect(res.pages).toBe(2);
    expect(res.trades).toHaveLength(page.data.length);
    expect(urls[0]!.searchParams.get('include_anomalous')).toBe('true');
    expect(urls[0]!.searchParams.get('per_page')).toBe('300');
    expect(urls[1]!.searchParams.get('cursor')).toBe('c1');
    const ts = res.trades.map((t) => Date.parse(t.attributes.block_timestamp));
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
  });

  it('sends from and to together for every 30-day window', async () => {
    const { client, urls } = clientFor(() => ({ data: [], meta: { next_cursor: null } }));
    const now = Math.floor(Date.now() / 1000);
    await getWalletTrades(client, 'W', now - 90 * DAY, now);
    expect(urls).toHaveLength(3);
    for (const u of urls) {
      expect(u.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
      expect(u.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    }
  });
});

describe('getWalletTrades page cap (bot-like wallets)', () => {
  const page = fixture('day0/wallet_trades_w2_p0.json') as {
    data: { id: string; attributes: { block_timestamp: string } }[];
  };

  it('fetches the newest window first, stops at maxPages and reports where swaps are complete', async () => {
    // Real trades served newest first, 5 per page, always with a next cursor (like a bot wallet).
    const sorted = [...page.data].sort(
      (a, b) => Date.parse(b.attributes.block_timestamp) - Date.parse(a.attributes.block_timestamp),
    );
    const { client, urls } = clientFor((url) => {
      const i = Number(url.searchParams.get('cursor') ?? 0);
      return { data: sorted.slice(i * 5, i * 5 + 5), meta: { next_cursor: String(i + 1) } };
    });
    const now = Math.floor(Date.now() / 1000);
    const res = await getWalletTrades(client, 'W', now - 90 * DAY, now, undefined, 2);
    expect(res.pages).toBe(2);
    expect(urls).toHaveLength(2);
    // newest 30-day window first: its `to` is the end of the range
    expect(urls[0]!.searchParams.get('to')).toBe(new Date(now * 1000).toISOString().slice(0, 16));
    const oldestFetched = Math.ceil(Date.parse(sorted[9]!.attributes.block_timestamp) / 1000);
    expect(res.complete_from).toBe(oldestFetched);
    for (const t of res.trades)
      expect(Date.parse(t.attributes.block_timestamp) / 1000).toBeGreaterThanOrEqual(oldestFetched);
  });

  it('reports complete_from null when every page was fetched', async () => {
    const { client } = clientFor(() => ({ data: page.data, meta: { next_cursor: null } }));
    const now = Math.floor(Date.now() / 1000);
    expect((await getWalletTrades(client, 'W', now - 10 * DAY, now)).complete_from).toBeNull();
  });
});

describe('getPoolOhlcv and getHoldersChart', () => {
  it('returns candles oldest first with interval seconds', async () => {
    const body = fixture('day0/pool_ohlcv_hour_before_entry.json');
    const { client } = clientFor(() => body);
    const res = await getPoolOhlcv(client, 'P', 'hour', 1, 1_796_709_378, 48);
    expect(res.intervalSeconds).toBe(3600);
    expect(res.candles.length).toBe(48);
    expect(res.candles[0]!.ts).toBeLessThan(res.candles.at(-1)!.ts);
  });

  it('rejects invalid aggregate', async () => {
    const { client } = clientFor(() => ({}));
    await expect(getPoolOhlcv(client, 'P', 'hour', 2, 0, 10)).rejects.toThrow(/aggregate/);
  });

  it('parses ISO holder points to unix seconds', async () => {
    const body = fixture('day0/holders_chart_max.json');
    const { client } = clientFor(() => body);
    const pts = await getHoldersChart(client, 'T', 'max');
    expect(pts.length).toBeGreaterThan(0);
    expect(Number.isInteger(pts[0]!.ts)).toBe(true);
  });
});
