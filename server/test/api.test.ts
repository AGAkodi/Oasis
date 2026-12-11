import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rulebookHash, type Rule } from '@oasis/shared';
import { ApiError, apiAccept, apiRules, nextRuleSet } from '../src/api/web.js';
import type { RulebookOnChain } from '../src/chain/client.js';
import { parseConfig } from '../src/config.js';
import { openDb, type DbHandle } from '../src/db/index.js';
import { rules } from '../src/db/schema.js';
import type { OasisDeps } from '../src/mcp/tools.js';

const W = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ';
// Hand-built rules (pure logic input, not CoinGecko data).
const r = (id: string, value: number): Rule => ({
  id,
  feature: 'pool_age_hours',
  op: '<',
  value,
  action: 'BLOCK',
  reason: `test ${id}`,
});
const A = r('a_rule', 6);
const B = r('b_rule', 24);
const C = r('c_rule', 2);

let handle: DbHandle;
let onchain: RulebookOnChain | null;
const deps = (): OasisDeps => ({
  db: handle.db,
  cg: {} as never,
  config: parseConfig({ COINGECKO_API_KEY: 'test' }),
  chain: { readRulebook: async () => onchain },
});
const chainWith = (rs: Rule[], version: number): RulebookOnChain => ({
  pda: 'p',
  authority: W,
  version,
  rules_hash: rulebookHash(rs),
  rule_count: rs.length,
  updated_at: 1,
});

beforeEach(async () => {
  handle = await openDb('memory:');
  onchain = null;
  await handle.db.insert(rules).values([
    { id: `${W}:a_rule`, wallet: W, rule: A, status: 'ACCEPTED', created_at: 1 },
    { id: `${W}:b_rule`, wallet: W, rule: B, status: 'PROPOSED', created_at: 1 },
    { id: `${W}:c_rule`, wallet: W, rule: C, status: 'PROPOSED', created_at: 1 },
  ]);
});
afterEach(async () => {
  await handle.close();
});

describe('web API', () => {
  it('nextRuleSet applies add and remove and reports invalid ids', () => {
    const all = [
      { rule: A, status: 'ACCEPTED' },
      { rule: B, status: 'PROPOSED' },
    ];
    expect(nextRuleSet(all, ['b_rule'], ['a_rule']).rules.map((x) => x.id)).toEqual(['b_rule']);
    expect(nextRuleSet(all, ['zz', 'a_rule'], ['b_rule']).problems).toHaveLength(3);
  });

  it('GET /api/rules returns the hash the trader must sign for a change', async () => {
    const out = await apiRules(deps(), new URLSearchParams({ wallet: W, add: 'b_rule' }));
    expect(out.change).toMatchObject({ rule_count: 2, problems: [] });
    expect(out.change?.rules_hash).toBe(rulebookHash([A, B]));
    expect(out.attribution).toBe('Data by CoinGecko');
  });

  it('marks rules accepted only when the on-chain hash matches the new set', async () => {
    // Chain still holds the old set: refused, nothing changes.
    onchain = chainWith([A], 1);
    await expect(apiAccept(deps(), { wallet: W, add: ['b_rule'] })).rejects.toMatchObject({
      status: 409,
    });
    expect(
      (await handle.db.select().from(rules)).filter((x) => x.status === 'ACCEPTED'),
    ).toHaveLength(1);

    // Chain now holds A + B at version 2: accepted and versioned.
    onchain = chainWith([A, B], 2);
    const out = await apiAccept(deps(), { wallet: W, add: ['b_rule'] });
    expect(out).toMatchObject({ accepted: ['a_rule', 'b_rule'], onchain_version: 2 });
    const rows = await handle.db.select().from(rules);
    const st = Object.fromEntries(
      rows.map((x) => [x.id.split(':')[1], [x.status, x.onchain_version]]),
    );
    expect(st).toEqual({
      a_rule: ['ACCEPTED', 2],
      b_rule: ['ACCEPTED', 2],
      c_rule: ['PROPOSED', null],
    });

    // Removing A needs the chain to hold B alone.
    onchain = chainWith([B], 3);
    await apiAccept(deps(), { wallet: W, remove: ['a_rule'] });
    const after = await handle.db.select().from(rules);
    expect(after.find((x) => x.id.endsWith('a_rule'))?.status).toBe('REMOVED');
  });

  it('rejects bad input', async () => {
    await expect(apiAccept(deps(), { wallet: 'nope', add: ['b_rule'] })).rejects.toBeInstanceOf(
      ApiError,
    );
    await expect(apiAccept(deps(), { wallet: W })).rejects.toMatchObject({ status: 400 });
    await expect(apiAccept(deps(), { wallet: W, add: ['zz'] })).rejects.toMatchObject({
      status: 400,
    });
  });
});
