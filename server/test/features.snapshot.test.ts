import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoinGeckoClient } from '../src/coingecko/client.js';
import { TokenBucket } from '../src/coingecko/limiter.js';
import { openDb, type DbHandle } from '../src/db/index.js';
import { evidence, outcomes, positions, snapshots } from '../src/db/schema.js';
import { loadEvidence, snapshotPositions } from '../src/features/snapshot.js';
import { fakeClock, fixture, jsonResponse } from './helpers.js';

// Plumbing test: a CLOSED position record placed at the timestamp of the real Day 0 candle
// fixture, served by a fake client that routes URLs to the real fixture bodies.
const POOL = 'J7SLUMCEDcFBZiXsJs2LzxNMhsW7Na4ywKEVLqyVhqvi';
const TOKEN = 'h649hRTwuLGWh68BzEq8EZqburVdLoiX8ckRcV3pump';
const ENTRY = 1_796_709_378;

function routedClient() {
  const clock = fakeClock();
  return new CoinGeckoClient({
    apiKey: 'test-key',
    clock,
    limiter: new TokenBucket(400, 40, clock),
    fetchImpl: (async (input: string | URL | Request) => {
      const u = new URL(String(input));
      const p = u.pathname;
      if (p.endsWith('/ohlcv/hour'))
        return jsonResponse(fixture('day0/pool_ohlcv_hour_before_entry.json'));
      if (p.endsWith('/ohlcv/minute'))
        return jsonResponse(fixture('day0/pool_ohlcv_minute5_after_entry.json'));
      if (p.endsWith(`/pools/${POOL}`)) return jsonResponse(fixture('day0/pool.json'));
      if (p.endsWith('/holders_chart'))
        return jsonResponse(fixture(`day0/holders_chart_${u.searchParams.get('days')}.json`));
      if (p.endsWith('/market_chart/range'))
        return jsonResponse(fixture('day0/sol_market_chart_range_90d.json'));
      return jsonResponse({ error: 'not routed' }, 404);
    }) as unknown as typeof fetch,
  });
}

describe('snapshotPositions (in-memory PGlite)', () => {
  let h: DbHandle;
  beforeAll(async () => {
    h = await openDb('memory:');
    await h.db.insert(positions).values({
      id: `W:${TOKEN}:t1`,
      wallet: 'W',
      token: TOKEN,
      pool_address: POOL,
      entry_ts: ENTRY,
      exit_ts: ENTRY + 4 * 3600,
      entry_price_usd: 0.0002,
      exit_price_usd: 0.0003,
      size_usd: 100,
      qty: 500_000,
      sold_qty: 500_000,
      proceeds_usd: 150,
      realized_pnl_usd: 50,
      hold_minutes: 240,
      status: 'CLOSED',
      entry_trade_ids: ['t1'],
      exit_trade_ids: ['t2'],
    });
  });
  afterAll(async () => h.close());

  it('stores an entry snapshot whose evidence ids resolve to point-in-time rows', async () => {
    const [res] = await snapshotPositions(h.db, routedClient(), 'W', { now: ENTRY + 2 * 86_400 });
    expect(res!.errors).toEqual([]);
    const snap = (await h.db.select().from(snapshots))[0]!;
    expect(snap.kind).toBe('ENTRY');
    const ev = await loadEvidence(h.db, [res!.position_id]);
    const f = snap.features as Record<string, { value: unknown; evidence_id: string | null }>;
    expect(f.ret_1h_prior!.value).toBeCloseTo(22.279550024, 6);
    for (const feat of Object.values(f)) {
      if (feat.evidence_id === null) continue;
      expect(ev.find((e) => e.eid === feat.evidence_id)?.value).toBe(feat.value);
    }
    for (const e of ev)
      if (e.point_in_time && e.as_of !== null) expect(e.as_of).toBeLessThanOrEqual(ENTRY);
  });

  it('keeps outcome metrics out of the evidence table', async () => {
    const out = await h.db.select().from(outcomes);
    expect(out).toHaveLength(1);
    const fields = (await h.db.select().from(evidence)).map((e) => e.field);
    for (const banned of [
      'return_at_exit_pct',
      'max_adverse_pct',
      'max_favourable_pct',
      'sol_return_pct',
    ]) {
      expect(fields).not.toContain(banned);
    }
  });

  it('is idempotent (re-running replaces evidence)', async () => {
    const before = (await h.db.select().from(evidence)).length;
    await snapshotPositions(h.db, routedClient(), 'W', { now: ENTRY + 2 * 86_400 });
    expect((await h.db.select().from(evidence)).length).toBe(before);
    expect(await h.db.select().from(snapshots)).toHaveLength(1);
  });
});
