import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CoinGeckoClient } from '../src/coingecko/client.js';
import { openDb, type DbHandle } from '../src/db/index.js';
import { verdicts } from '../src/db/schema.js';
import { settleDue, settlementResult } from '../src/jobs/settler.js';
import { fakeClock, fixture, jsonResponse } from './helpers.js';

// Real token_price response for BONK (scripts/capture-check.ts).
const manifest = fixture('check/manifest.json') as { token_mint: string; checked_at: number };
const priceBody = fixture('check/token_price.json') as {
  data: { attributes: { token_prices: Record<string, string> } };
};
const MINT = manifest.token_mint;
const LIVE = Number(priceBody.data.attributes.token_prices[MINT]);
const WALLET = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ';
const T0 = 1_796_000_000;

describe('settlementResult (hand-computed)', () => {
  it('BUY: PROCEED is right only when the return beats the 1% cost', () => {
    expect(settlementResult('BUY', 'PROCEED', 3, 1)).toEqual({ result: 'RIGHT', net_pct: 2 });
    expect(settlementResult('BUY', 'PROCEED', 1, 1)).toEqual({ result: 'WRONG', net_pct: 0 });
    expect(settlementResult('BUY', 'PROCEED', -5, 1).result).toBe('WRONG');
  });
  it('BUY: CAUTION and BLOCK are right when the net is 0 or below', () => {
    expect(settlementResult('BUY', 'CAUTION', 0.5, 1).result).toBe('RIGHT');
    expect(settlementResult('BUY', 'BLOCK', -10, 1).result).toBe('RIGHT');
    expect(settlementResult('BUY', 'BLOCK', 4, 1).result).toBe('WRONG');
  });
  it('SELL mirrors BUY', () => {
    expect(settlementResult('SELL', 'PROCEED', -3, 1)).toEqual({ result: 'RIGHT', net_pct: 2 });
    expect(settlementResult('SELL', 'PROCEED', 2, 1).result).toBe('WRONG');
    expect(settlementResult('SELL', 'BLOCK', 2, 1).result).toBe('RIGHT');
  });
});

let handle: DbHandle;
let settled: { seq: number; price: number | null; result: number }[];
// null = the price read fails (CoinGecko 404), so no price is available.
const cg = (prices: unknown) =>
  new CoinGeckoClient({
    apiKey: 'test',
    clock: fakeClock(),
    fetchImpl: (async () =>
      prices === null ? jsonResponse({}, 404) : jsonResponse(prices)) as unknown as typeof fetch,
  });
const base = {
  wallet: WALLET,
  token: MINT,
  side: 'BUY' as const,
  size_usd: 100,
  confidence: 0,
  rulebook_version: 0,
  evidence_hash: 'h',
  horizon_hours: 1,
  committed_tx: 'c',
  committed_at: T0,
  created_at: T0,
};

beforeEach(async () => {
  handle = await openDb('memory:');
  settled = [];
});
afterEach(async () => {
  await handle.close();
});

const deps = (prices: unknown, now: number) => ({
  db: handle.db,
  cg: cg(prices),
  settle: async (_w: string, seq: number, price: number | null, result: number) => {
    settled.push({ seq, price, result });
    return { signature: `s${seq}` };
  },
  defaultCostPct: 1,
  graceHours: 24,
  now: () => now,
});

describe('settleDue', () => {
  it('settles only verdicts past their horizon, with the hand-computed result', async () => {
    // Entry 2% below the real live price: return = LIVE / (LIVE / 1.02) - 1 = +2%, net +1%.
    await handle.db.insert(verdicts).values([
      { ...base, seq: 0, decision: 'PROCEED', entry_price_usd: LIVE / 1.02 },
      { ...base, seq: 1, decision: 'CAUTION', entry_price_usd: LIVE / 1.02 },
      { ...base, seq: 2, decision: 'PROCEED', entry_price_usd: LIVE, horizon_hours: 24 },
    ]);
    const r = await settleDue(deps(priceBody, T0 + 3600));
    expect(r.map((x) => [x.seq, x.status, x.result])).toEqual([
      [0, 'settled', 'RIGHT'],
      [1, 'settled', 'WRONG'],
    ]);
    expect(r[0]?.return_pct).toBeCloseTo(2, 9);
    expect(settled.map((s) => s.result)).toEqual([1, 2]);
    const rows = await handle.db.select().from(verdicts);
    const s0 = rows.find((v) => v.seq === 0);
    expect(s0).toMatchObject({ settled_tx: 's0', result: 'RIGHT', cost_assumption_pct: 1 });
    expect(s0?.outcome_price_usd).toBe(LIVE);
    expect(rows.find((v) => v.seq === 2)?.settled_tx).toBeNull();
    // A second run does nothing more.
    expect(await settleDue(deps(priceBody, T0 + 3600))).toEqual([]);
  });

  it('waits for a missing price, then settles NEUTRAL after the grace period', async () => {
    await handle.db
      .insert(verdicts)
      .values({ ...base, seq: 0, decision: 'PROCEED', entry_price_usd: 1 });
    expect((await settleDue(deps(null, T0 + 3600)))[0]?.status).toBe('waiting_for_price');
    expect(settled).toHaveLength(0);
    const late = await settleDue(deps(null, T0 + 3600 + 25 * 3600));
    expect(late[0]).toMatchObject({ status: 'settled', result: 'NEUTRAL', return_pct: null });
    expect(settled[0]).toEqual({ seq: 0, price: null, result: 3 });
  });

  it('settles NEUTRAL when no entry price was known at commit', async () => {
    await handle.db
      .insert(verdicts)
      .values({ ...base, seq: 0, decision: 'BLOCK', entry_price_usd: null });
    const r = await settleDue(deps(priceBody, T0 + 3600));
    expect(r[0]).toMatchObject({ status: 'settled', result: 'NEUTRAL' });
  });
});
