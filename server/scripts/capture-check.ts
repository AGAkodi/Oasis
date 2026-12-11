/**
 * pnpm tsx scripts/capture-check.ts [mint]
 * Capture the real CoinGecko responses check_trade reads for one token at one moment, into
 * fixtures/check/. Used by the check_trade tests. Never edit the saved bodies.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';

const BASE = 'https://pro-api.coingecko.com/api/v3';
const mint = process.argv[2] ?? 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const config = loadConfig();
const key = config.COINGECKO_API_KEY;
const dir = join(import.meta.dirname, '..', 'fixtures', 'check');
mkdirSync(dir, { recursive: true });

const get = async (path: string, params: Record<string, string | number> = {}) => {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  const res = await fetch(u, { headers: { 'x-cg-pro-api-key': key, accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return { url: u.toString(), body: (await res.json()) as unknown };
};

const now = Math.floor(Date.now() / 1000);
const entries: { name: string; url: string; fetched_at: string }[] = [];
const save = (name: string, r: { url: string; body: unknown }) => {
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(r.body, null, 2) + '\n');
  entries.push({ name, url: r.url, fetched_at: new Date().toISOString() });
};

const pools = await get(`/onchain/networks/solana/tokens/${mint}/pools`);
save('token_pools', pools);
const top = (pools.body as { data: { attributes: { address: string } }[] }).data[0];
if (!top) throw new Error('no pool');
save(
  'pool_ohlcv_hour',
  await get(`/onchain/networks/solana/pools/${top.attributes.address}/ohlcv/hour`, {
    aggregate: 1,
    before_timestamp: now,
    limit: 48,
    currency: 'usd',
    token: mint,
  }),
);
save(
  'holders_chart_30',
  await get(`/onchain/networks/solana/tokens/${mint}/holders_chart`, { days: 30 }),
);
save('token_info', await get(`/onchain/networks/solana/tokens/${mint}/info`));
save(
  'token_price',
  await get(`/onchain/simple/networks/solana/token_price/${mint}`, {
    include_total_reserve_in_usd: 'true',
  }),
);
writeFileSync(
  join(dir, 'manifest.json'),
  JSON.stringify(
    { token_mint: mint, pool: top.attributes.address, checked_at: now, entries },
    null,
    2,
  ) + '\n',
);
console.log(
  `Saved ${entries.length} responses for ${mint} (pool ${top.attributes.address}) at ${now}.`,
);
