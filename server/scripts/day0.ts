/**
 * Day 0 gate: call every endpoint Oasis uses once against a real public wallet and its tokens,
 * save the raw JSON bodies to server/fixtures/day0/, and check each against its zod schema.
 * Usage: pnpm day0 [wallet]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { z } from 'zod';
import { QUOTE_TOKEN_SET, QUOTE_TOKENS } from '@oasis/shared';
import { loadConfig } from '../src/config.js';
import {
  CoinGeckoClient,
  CoinGeckoError,
  holdersChartSchema,
  isoMinute,
  marketChartRangeSchema,
  ohlcvSchema,
  poolSchema,
  splitWindows,
  tokenInfoSchema,
  tokenPriceSchema,
  topHoldersSchema,
  topTradersSchema,
  walletPnlSchema,
  walletTradesPageSchema,
  type QueryValue,
  type WalletTrade,
} from '../src/coingecko/index.js';
import { createLogger } from '../src/log.js';

// Public wallet chosen in phase 1 (see DECISIONS.md). Not affiliated with Oasis.
const DEFAULT_WALLET = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'fixtures', 'day0');
mkdirSync(outDir, { recursive: true });

const config = loadConfig();
const client = new CoinGeckoClient({
  apiKey: config.COINGECKO_API_KEY,
  logger: createLogger({ component: 'day0' }),
});

interface ManifestEntry {
  name: string;
  endpoint: string;
  url: string;
  fetched_at: string;
  ok: boolean;
  schema_ok: boolean | null;
  status: number | null;
  error?: string;
  note?: string;
}
const manifest: ManifestEntry[] = [];

async function call<S extends z.ZodType>(
  name: string,
  endpoint: string,
  path: string,
  query: Record<string, QueryValue>,
  schema: S,
  note?: string,
): Promise<z.infer<S> | undefined> {
  const url = client.buildUrl(path, query);
  const fetched_at = new Date().toISOString();
  try {
    const body = await client.getRaw(path, query);
    writeFileSync(join(outDir, `${name}.json`), JSON.stringify(body, null, 2));
    const parsed = schema.safeParse(body);
    manifest.push({
      name,
      endpoint,
      url,
      fetched_at,
      ok: true,
      schema_ok: parsed.success,
      status: 200,
      ...(parsed.success
        ? {}
        : {
            error: parsed.error.issues
              .slice(0, 3)
              .map((i) => `${i.path.join('.')}: ${i.message}`)
              .join('; '),
          }),
      ...(note ? { note } : {}),
    });
    console.log(`${parsed.success ? 'OK  ' : 'SHAPE'} ${name}`);
    return parsed.success ? parsed.data : undefined;
  } catch (e) {
    const err = e as CoinGeckoError;
    manifest.push({
      name,
      endpoint,
      url,
      fetched_at,
      ok: false,
      schema_ok: null,
      status: err.status ?? null,
      error: err.message,
    });
    console.log(`FAIL ${name}: ${err.message}`);
    return undefined;
  }
}

const wallet = process.argv[2] ?? DEFAULT_WALLET;
const now = Math.floor(Date.now() / 1000);
const enc = encodeURIComponent;

// 1. Wallet trades, 90 days in 30-day windows (first page of each window saved as a fixture).
const trades: WalletTrade[] = [];
for (const [i, w] of splitWindows(now - 90 * 86_400, now).entries()) {
  let cursor: string | undefined;
  let page = 0;
  do {
    const res = await call(
      `wallet_trades_w${i}_p${page}`,
      '/onchain/networks/solana/wallets/{address}/trades',
      `/onchain/networks/solana/wallets/${enc(wallet)}/trades`,
      {
        from: isoMinute(w.from),
        to: isoMinute(w.to),
        per_page: 300,
        include_anomalous: true,
        cursor,
      },
      walletTradesPageSchema,
    );
    if (!res) break;
    trades.push(...res.data);
    cursor = res.meta?.next_cursor ?? undefined;
    page++;
  } while (cursor);
}

// 2. Wallet PnL.
await call(
  'wallet_pnl',
  '/onchain/wallets/{address}/pnl',
  `/onchain/wallets/${enc(wallet)}/pnl`,
  { networks: 'solana', per_page: 300, page: 1 },
  walletPnlSchema,
);

// Pick the demo token: the non-quote token with the most trades, and its pool.
const counts = new Map<string, { n: number; pool: string; firstTs: string }>();
for (const t of trades) {
  const a = t.attributes;
  for (const tok of [a.from_token_address, a.to_token_address]) {
    if (QUOTE_TOKEN_SET.has(tok)) continue;
    const c = counts.get(tok) ?? { n: 0, pool: a.pool_address, firstTs: a.block_timestamp };
    c.n++;
    counts.set(tok, c);
  }
}
const [token, info] = [...counts.entries()].sort((a, b) => b[1].n - a[1].n)[0] ?? [];
if (!token || !info) {
  console.log('No non-quote token traded; cannot fetch token fixtures.');
} else {
  console.log(`demo token ${token} (${info.n} trades), pool ${info.pool}`);
  const entryTs = Math.floor(Date.parse(info.firstTs) / 1000);

  await call(
    'pool',
    '/onchain/networks/solana/pools/{pool}',
    `/onchain/networks/solana/pools/${enc(info.pool)}`,
    {},
    poolSchema,
  );
  await call(
    'pool_ohlcv_hour_before_entry',
    '/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}',
    `/onchain/networks/solana/pools/${enc(info.pool)}/ohlcv/hour`,
    { aggregate: 1, before_timestamp: entryTs, limit: 48, currency: 'usd', token: 'base' },
    ohlcvSchema,
    `48 hourly candles up to the first trade of the wallet in this token at ${info.firstTs}`,
  );
  await call(
    'pool_ohlcv_minute5_after_entry',
    '/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}',
    `/onchain/networks/solana/pools/${enc(info.pool)}/ohlcv/minute`,
    {
      aggregate: 5,
      before_timestamp: Math.min(entryTs + 24 * 3600, now),
      limit: 300,
      currency: 'usd',
      token: 'base',
    },
    ohlcvSchema,
    '5-minute candles covering the 24 h after the first trade (outcome scoring)',
  );
  await call(
    'token_info',
    '/onchain/networks/solana/tokens/{address}/info',
    `/onchain/networks/solana/tokens/${enc(token)}/info`,
    {},
    tokenInfoSchema,
  );
  await call(
    'holders_chart_max',
    '/onchain/networks/solana/tokens/{address}/holders_chart',
    `/onchain/networks/solana/tokens/${enc(token)}/holders_chart`,
    { days: 'max' },
    holdersChartSchema,
  );
  await call(
    'holders_chart_30',
    '/onchain/networks/solana/tokens/{address}/holders_chart',
    `/onchain/networks/solana/tokens/${enc(token)}/holders_chart`,
    { days: '30' },
    holdersChartSchema,
    'days=30 is daily; days=max is weekly',
  );
  await call(
    'top_holders',
    '/onchain/networks/solana/tokens/{address}/top_holders',
    `/onchain/networks/solana/tokens/${enc(token)}/top_holders`,
    {},
    topHoldersSchema,
  );
  await call(
    'token_price',
    '/onchain/simple/networks/solana/token_price/{addresses}',
    `/onchain/simple/networks/solana/token_price/${[token, QUOTE_TOKENS.WSOL].map(enc).join(',')}`,
    { include_total_reserve_in_usd: true },
    tokenPriceSchema,
  );
  await call(
    'top_traders',
    '/onchain/networks/solana/tokens/{token}/top_traders',
    `/onchain/networks/solana/tokens/${enc(token)}/top_traders`,
    { sort: 'realized_pnl_usd_desc', include_address_label: true },
    topTradersSchema,
  );
}

// SOL history for the hold-SOL baseline, same 90 days.
await call(
  'sol_market_chart_range_90d',
  '/coins/solana/market_chart/range',
  '/coins/solana/market_chart/range',
  { vs_currency: 'usd', from: now - 90 * 86_400, to: now },
  marketChartRangeSchema,
);

writeFileSync(
  join(outDir, 'manifest.json'),
  JSON.stringify(
    {
      wallet,
      wallet_note: 'Public wallet, not affiliated with Oasis.',
      generated_at: new Date().toISOString(),
      network_calls: client.calls,
      trades_90d: trades.length,
      entries: manifest,
    },
    null,
    2,
  ),
);
const failed = manifest.filter((m) => !m.ok || m.schema_ok === false);
console.log(
  `\n${manifest.length} calls, ${failed.length} failed or mismatched, ${trades.length} trades in 90 days`,
);
process.exit(failed.length ? 1 : 0);
