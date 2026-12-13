import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ATTRIBUTION, DISCLAIMER } from '@oasis/shared';
import { CoinGeckoClient } from '../src/coingecko/client.js';
import { parseConfig } from '../src/config.js';
import { openDb, type DbHandle } from '../src/db/index.js';
import { rules } from '../src/db/schema.js';
import { createOasisServer } from '../src/mcp/server.js';
import type { OasisDeps } from '../src/mcp/tools.js';
import { fakeClock, fixture, jsonResponse } from './helpers.js';

// Real response captured from CoinGecko for a wallet that has never swapped on Solana mainnet.
const EMPTY_WALLET = '4zrAZWPvVHvTmCZy2as7PPqma6GBpfDX65fb4186F58x';
const DEMO = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ';
const emptyTrades = fixture('empty_wallet/wallet_trades.json');

let handle: DbHandle;
let client: Client;
let calls: string[];

beforeAll(async () => {
  handle = await openDb('memory:');
  calls = [];
  const cg = new CoinGeckoClient({
    apiKey: 'test',
    clock: fakeClock(),
    fetchImpl: (async (url: string | URL) => {
      calls.push(String(url));
      if (String(url).includes('/trades')) return jsonResponse(emptyTrades);
      return jsonResponse({}, 404);
    }) as typeof fetch,
  });
  const deps: OasisDeps = {
    db: handle.db,
    cg,
    config: parseConfig({ COINGECKO_API_KEY: 'test', PUBLIC_BASE_URL: 'https://oasis.example' }),
  };
  const server = createOasisServer(deps);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(b);
});

afterAll(async () => {
  await client.close();
  await handle.close();
});

const text = (r: Awaited<ReturnType<Client['callTool']>>) =>
  (r.content as { type: string; text: string }[]).map((c) => c.text).join('\n');

describe('MCP server', () => {
  it('advertises its title and the Oasis icon', () => {
    const info = client.getServerVersion();
    expect(info?.title).toBe('Oasis');
    const icon = info?.icons?.[0];
    expect(icon?.mimeType).toBe('image/svg+xml');
    const svg = Buffer.from(String(icon?.src).split(',')[1] ?? '', 'base64').toString('utf8');
    expect(svg).toMatch(/^<svg[\s\S]*fill-rule="evenodd"[\s\S]*<\/svg>$/);
  });

  it('lists the five tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'analyze_wallet',
      'check_trade',
      'get_rulebook',
      'get_track_record',
      'propose_rule_change',
    ]);
  });

  it('analyze_wallet on a wallet with no swaps returns a clear empty result', async () => {
    const r = await client.callTool({
      name: 'analyze_wallet',
      arguments: { wallet: EMPTY_WALLET, lookback_days: 30 },
    });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/No swaps found/);
    expect(r.structuredContent).toMatchObject({
      wallet: EMPTY_WALLET,
      swaps: 0,
      closed_positions: 0,
      attribution: ATTRIBUTION,
      disclaimer: DISCLAIMER,
    });
    // One 30-day window, one page; nothing else is fetched for an empty wallet.
    expect(calls.filter((c) => c.includes('/trades'))).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  it('rejects an invalid address with a clear error', async () => {
    const r = await client.callTool({
      name: 'analyze_wallet',
      arguments: { wallet: '0xdeadbeef' },
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/not a valid Solana address/);
  });

  it('get_rulebook returns accepted and proposed rules with the hash', async () => {
    const rule = {
      id: 'pool_age_hours_lt_6',
      feature: 'pool_age_hours',
      op: '<',
      value: 6,
      action: 'BLOCK',
      reason: 'Pool age is under 6 h',
    };
    await handle.db.insert(rules).values([
      { id: `${DEMO}:${rule.id}`, wallet: DEMO, rule, status: 'ACCEPTED', created_at: 1 },
      {
        id: `${DEMO}:x_lt_1`,
        wallet: DEMO,
        rule: {
          ...rule,
          id: 'size_vs_hourly_vol_gte_20',
          feature: 'size_vs_hourly_vol',
          op: '>=',
          value: 20,
        },
        status: 'PROPOSED',
        created_at: 1,
      },
    ]);
    const r = await client.callTool({ name: 'get_rulebook', arguments: { wallet: DEMO } });
    expect(r.isError).toBeFalsy();
    const j = r.structuredContent as Record<string, unknown>;
    expect((j.accepted as unknown[]).length).toBe(1);
    expect((j.proposed as unknown[]).length).toBe(1);
    expect(j.rules_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(j.attribution).toBe(ATTRIBUTION);
  });

  it('propose_rule_change returns a signing link and never signs', async () => {
    const r = await client.callTool({
      name: 'propose_rule_change',
      arguments: {
        wallet: DEMO,
        add: ['size_vs_hourly_vol_gte_20'],
        remove: ['pool_age_hours_lt_6'],
      },
    });
    expect(r.isError).toBeFalsy();
    const url = new URL((r.structuredContent as { signing_url: string }).signing_url);
    expect(url.origin + url.pathname).toBe('https://oasis.example/sign');
    expect(url.searchParams.get('wallet')).toBe(DEMO);
    expect(url.searchParams.get('add')).toBe('size_vs_hourly_vol_gte_20');
    expect(url.searchParams.get('remove')).toBe('pool_age_hours_lt_6');
    expect(text(r)).toMatch(/never signs/);
  });

  it('propose_rule_change rejects unknown or already-accepted ids', async () => {
    const r = await client.callTool({
      name: 'propose_rule_change',
      arguments: { wallet: DEMO, add: ['pool_age_hours_lt_6', 'nope'] },
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/already accepted/);
    expect(text(r)).toMatch(/nope is not a known rule/);
  });
});

describe('get_rulebook with on-chain reads', () => {
  it('reports a match when the DB rules hash to the signed on-chain value, and a mismatch otherwise', async () => {
    const { getRulebookTool } = await import('../src/mcp/tools.js');
    const { rulebookHash, ruleSchema } = await import('@oasis/shared');
    const rows = await handle.db.select().from(rules);
    const acceptedHash = rulebookHash(
      rows
        .filter((r) => r.wallet === DEMO && r.status === 'ACCEPTED')
        .map((r) => ruleSchema.parse(r.rule)),
    );
    const onchain = (hash: string) => ({
      pda: 'x',
      authority: DEMO,
      version: 3,
      rules_hash: hash,
      rule_count: 1,
      updated_at: 1,
    });
    const base = {
      db: handle.db,
      cg: {} as never,
      config: parseConfig({ COINGECKO_API_KEY: 'test' }),
    };
    const ok = await getRulebookTool(
      { ...base, chain: { readRulebook: async () => onchain(acceptedHash) } },
      DEMO,
    );
    expect(ok.json).toMatchObject({
      hash_match: true,
      onchain_version: 3,
      source: 'chain+database',
    });
    const bad = await getRulebookTool(
      { ...base, chain: { readRulebook: async () => onchain('0'.repeat(64)) } },
      DEMO,
    );
    expect(bad.json).toMatchObject({ hash_match: false });
    expect(bad.text).toMatch(/MISMATCH/);
    const none = await getRulebookTool(
      { ...base, chain: { readRulebook: async () => null } },
      DEMO,
    );
    expect(none.json).toMatchObject({ hash_match: null, onchain: null });
    expect(none.text).toMatch(/No rulebook signed on-chain yet/);
  });
});

describe('every tool output carries the attribution and disclaimer', () => {
  const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const calls: [string, Record<string, unknown>][] = [
    ['analyze_wallet', { wallet: EMPTY_WALLET }],
    ['get_rulebook', { wallet: DEMO }],
    ['propose_rule_change', { wallet: DEMO, add: ['no_such_rule'] }],
    ['check_trade', { wallet: DEMO, token_mint: BONK, side: 'BUY', size_usd: 10 }],
    ['get_track_record', { wallet: DEMO }],
    ['get_rulebook', { wallet: 'not-a-wallet' }],
  ];
  it.each(calls)('%s %j', async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    expect(text(r)).toContain(ATTRIBUTION);
    expect(text(r)).toContain(DISCLAIMER);
    if (!r.isError) {
      expect(r.structuredContent).toMatchObject({
        attribution: ATTRIBUTION,
        disclaimer: DISCLAIMER,
      });
    }
  });
});
