import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoinGeckoClient } from '../src/coingecko/client.js';
import { TokenBucket } from '../src/coingecko/limiter.js';
import { openDb, type DbHandle } from '../src/db/index.js';
import { crosscheckPnl } from '../src/ingest/crosscheck.js';
import { buildPositions } from '../src/ingest/positions.js';
import { loadPositions, replacePositions } from '../src/ingest/store.js';
import { loadTrades, syncTrades } from '../src/ingest/syncTrades.js';
import { fakeClock, fixture, jsonResponse } from './helpers.js';

const WALLET = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ'; // public demo wallet
const pages = [0, 1, 2].map(
  (i) => fixture(`day0/wallet_trades_w${i}_p0.json`) as { data: unknown[] },
);

/** Serves the three real 30-day pages in order, regardless of the exact window dates. */
function fixtureClient() {
  let i = 0;
  const clock = fakeClock();
  return new CoinGeckoClient({
    apiKey: 'test-key',
    clock,
    limiter: new TokenBucket(400, 40, clock),
    fetchImpl: (async () =>
      jsonResponse({ ...pages[i++ % 3], meta: { next_cursor: null } })) as unknown as typeof fetch,
  });
}

describe('sync into the database (in-memory PGlite, real fixture pages)', () => {
  let h: DbHandle;
  beforeAll(async () => {
    h = await openDb('memory:');
  });
  afterAll(async () => h.close());

  it('applies migrations, stores every trade once, and is idempotent', async () => {
    const s1 = await syncTrades(h.db, fixtureClient(), WALLET, { now: 1_797_000_000 });
    expect(s1.fetched).toBe(114);
    expect(s1.anomalous).toBe(5);
    await syncTrades(h.db, fixtureClient(), WALLET, { now: 1_797_000_000 });
    const rows = await loadTrades(h.db, WALLET);
    expect(rows).toHaveLength(114);
    // two swaps of the same pair inside one tx are both kept
    const txKeys = new Set(rows.map((r) => `${r.tx_hash}|${r.from_token}|${r.to_token}`));
    expect(txKeys.size).toBeLessThan(rows.length);
  });

  it('rebuilds positions from stored trades and replaces them', async () => {
    const build = buildPositions(WALLET, await loadTrades(h.db, WALLET));
    await replacePositions(h.db, WALLET, build.positions);
    await replacePositions(h.db, WALLET, build.positions);
    const stored = await loadPositions(h.db, WALLET);
    expect(stored).toHaveLength(build.positions.length);
    const p = stored.find((x) => x.token.startsWith('biddm3N7'));
    expect(p?.realized_pnl_usd).toBeCloseTo(17.370753727, 6);
  });

  it('cross-checks realized PnL against the real CoinGecko PnL fixture', async () => {
    const build = buildPositions(WALLET, await loadTrades(h.db, WALLET));
    const pnl = fixture('day0/wallet_pnl.json') as {
      data: { attributes: { token_stats: never[] } };
    };
    const check = crosscheckPnl(build, pnl.data.attributes.token_stats);
    expect(check.tokens_compared).toBeGreaterThan(10);
    expect(check.diff_pct).not.toBeNull();
    // reason is only written when the gap is over 5%
    expect(check.reason === null).toBe(!check.over_threshold);
  });
});
