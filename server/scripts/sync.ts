/**
 * pnpm sync <wallet> [lookback_days]
 * Sync trades, rebuild positions, cross-check realized PnL against CoinGecko, print a summary.
 */
import { loadConfig } from '../src/config.js';
import { createCoinGeckoClient, getWalletPnl } from '../src/coingecko/index.js';
import { openDb } from '../src/db/index.js';
import { pnlCrosschecks } from '../src/db/schema.js';
import { crosscheckPnl } from '../src/ingest/crosscheck.js';
import { buildPositions } from '../src/ingest/positions.js';
import { replacePositions } from '../src/ingest/store.js';
import { loadTrades, syncTrades } from '../src/ingest/syncTrades.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const wallet = process.argv[2];
if (!wallet) {
  console.error('usage: pnpm sync <wallet> [lookback_days]');
  process.exit(2);
}
const lookbackDays = process.argv[3] ? Number(process.argv[3]) : undefined;

const config = loadConfig();
const cacheDir = join(dirname(fileURLToPath(import.meta.url)), '..', '.cache');
const cg = createCoinGeckoClient(config, cacheDir);
const { db, close, kind } = await openDb(config.DATABASE_URL);

const usd = (x: number | null) =>
  x === null ? 'missing' : `${x < 0 ? '-' : ''}$${Math.abs(x).toFixed(2)}`;

try {
  const sync = await syncTrades(db, cg, wallet, lookbackDays ? { lookbackDays } : {});
  const rows = await loadTrades(db, wallet);
  const build = buildPositions(wallet, rows);
  await replacePositions(db, wallet, build.positions);

  const closed = build.positions.filter((p) => p.status === 'CLOSED');
  const partial = build.positions.filter((p) => p.status === 'PARTIAL');
  const open = build.positions.filter((p) => p.status === 'OPEN');
  const realizedClosed = closed.reduce((s, p) => s + (p.realized_pnl_usd ?? 0), 0);
  const realizedAll = [...closed, ...partial].reduce((s, p) => s + (p.realized_pnl_usd ?? 0), 0);
  const wins = closed.filter((p) => (p.realized_pnl_usd ?? 0) > 0).length;

  console.log(`\nWallet ${wallet} (public wallet), db: ${kind}`);
  console.log(
    `Synced ${sync.fetched} swaps from ${new Date(sync.from * 1000).toISOString().slice(0, 10)} to ${new Date(sync.to * 1000).toISOString().slice(0, 10)} ` +
      `(${sync.windows} windows, ${sync.pages} pages). Anomalous excluded: ${build.stats.anomalous_excluded}. Stored trades: ${rows.length}.`,
  );
  console.log(
    `Positions: ${closed.length} closed, ${partial.length} partial, ${open.length} open. ` +
      `Unmatched sells (no earlier buy in window, no PnL): ${build.stats.unmatched_sells.length}.`,
  );
  console.log('\nClosed positions:');
  for (const p of closed) {
    console.log(
      `  ${new Date(p.entry_ts * 1000).toISOString().slice(0, 16)}  ${p.token.slice(0, 8)}  size ${usd(p.size_usd)}  ` +
        `pnl ${usd(p.realized_pnl_usd)}  hold ${p.hold_minutes === null ? 'missing' : p.hold_minutes.toFixed(0) + 'm'}`,
    );
  }
  console.log('\nOpen and partial positions (not used in pattern stats):');
  for (const p of [...partial, ...open]) {
    console.log(
      `  ${new Date(p.entry_ts * 1000).toISOString().slice(0, 16)}  ${p.token.slice(0, 8)}  ${p.status}  size ${usd(p.size_usd)}  ` +
        `sold ${((p.sold_qty / p.qty) * 100).toFixed(0)}%  realized so far ${usd(p.realized_pnl_usd)}`,
    );
  }
  console.log(
    `\nRealized PnL, closed positions (n=${closed.length}, ${wins} wins): ${usd(realizedClosed)}`,
  );
  console.log(
    `Realized PnL incl. partial exits (n=${closed.length + partial.length}): ${usd(realizedAll)}`,
  );

  const cgPnl = await getWalletPnl(cg, wallet);
  const check = crosscheckPnl(build, cgPnl.tokens);
  await db.insert(pnlCrosschecks).values({
    wallet,
    checked_at: Math.floor(Date.now() / 1000),
    oasis_realized_usd: check.oasis_realized_usd,
    coingecko_realized_usd: check.coingecko_realized_usd,
    diff_usd: check.diff_usd,
    diff_pct: check.diff_pct,
    tokens_compared: check.tokens_compared,
    reason: check.reason,
    details: check.tokens,
  });
  console.log(
    `\nPnL cross-check vs CoinGecko over ${check.tokens_compared} tokens: Oasis ${usd(check.oasis_realized_usd)}, ` +
      `CoinGecko ${usd(check.coingecko_realized_usd)}, diff ${usd(check.diff_usd)}` +
      `${check.diff_pct === null ? '' : ` (${check.diff_pct.toFixed(1)}%)`}`,
  );
  if (check.reason) console.log(`Reason: ${check.reason}`);
  console.log(
    "\nData by CoinGecko. PnL figures are Oasis's own computation, not CoinGecko data or financial advice.",
  );
} finally {
  await close();
}
