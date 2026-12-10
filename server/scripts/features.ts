/**
 * pnpm features <wallet>
 * Build point-in-time entry snapshots and outcome metrics for a synced wallet's closed positions.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { createCoinGeckoClient } from '../src/coingecko/index.js';
import { openDb } from '../src/db/index.js';
import { snapshotPositions } from '../src/features/snapshot.js';
import { createLogger } from '../src/log.js';

const wallet = process.argv[2];
if (!wallet) {
  console.error('usage: pnpm features <wallet>');
  process.exit(2);
}
const config = loadConfig();
const cg = createCoinGeckoClient(
  config,
  join(dirname(fileURLToPath(import.meta.url)), '..', '.cache'),
);
const { db, close } = await openDb(config.DATABASE_URL);

const fmt = (v: number | string | null, digits = 1) =>
  v === null ? 'missing' : typeof v === 'number' ? v.toFixed(digits) : v;

try {
  const res = await snapshotPositions(db, cg, wallet, {
    log: createLogger({ component: 'features' }),
  });
  console.log(
    `\nEntry snapshots for ${res.length} closed positions of ${wallet} (public wallet). CoinGecko calls: ${cg.calls}.`,
  );
  console.log(
    'entry            token     age_h   ret1h%  ret24h%  size/vol%  holders  | exit%   MAE%    MFE%    SOL%',
  );
  for (const r of res) {
    const f = r.features;
    const o = r.outcome;
    const id = r.position_id.split(':');
    console.log(
      [
        (id[1] ?? '').slice(0, 8).padEnd(9),
        fmt(f.pool_age_hours.value).padStart(7),
        fmt(f.ret_1h_prior.value).padStart(8),
        fmt(f.ret_24h_prior.value).padStart(8),
        fmt(f.size_vs_hourly_vol.value, 2).padStart(10),
        fmt(f.holder_count.value, 0).padStart(8),
        ' |',
        fmt(o?.return_at_exit_pct ?? null).padStart(6),
        fmt(o?.max_adverse_pct ?? null).padStart(7),
        fmt(o?.max_favourable_pct ?? null).padStart(7),
        fmt(o?.sol_return_pct ?? null, 2).padStart(7),
        r.errors.length ? `  [${r.errors.length} error(s)]` : '',
      ].join(' '),
    );
  }
  const missing: Record<string, number> = {};
  for (const r of res)
    for (const [k, f] of Object.entries(r.features))
      if (f.value === null) missing[k] = (missing[k] ?? 0) + 1;
  console.log(`\nMissing values (shown as missing, never filled): ${JSON.stringify(missing)}`);
  console.log("Data by CoinGecko. Features are Oasis's own computation, not CoinGecko data.");
} finally {
  await close();
}
