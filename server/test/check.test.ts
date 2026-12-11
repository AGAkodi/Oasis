import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rulebookHash, type Rule } from '@oasis/shared';
import { eq } from 'drizzle-orm';
import type { LlmProvider } from '../src/agents/llm.js';
import { CoinGeckoClient } from '../src/coingecko/client.js';
import { parseConfig } from '../src/config.js';
import { openDb, type DbHandle } from '../src/db/index.js';
import { rules, verdicts } from '../src/db/schema.js';
import { checkTradeTool, type CommitRequest } from '../src/mcp/check.js';
import type { OasisDeps } from '../src/mcp/tools.js';
import { fakeClock, fixture, jsonResponse } from './helpers.js';

// Real CoinGecko responses for one token at one moment (scripts/capture-check.ts).
const manifest = fixture('check/manifest.json') as { token_mint: string; checked_at: number };
const MINT = manifest.token_mint;
const NOW = manifest.checked_at;
const WALLET = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ';

const route = (url: string) => {
  if (url.includes('/pools?') || /\/tokens\/[^/]+\/pools$/.test(url.split('?')[0] ?? ''))
    return fixture('check/token_pools.json');
  if (url.includes('/ohlcv/')) return fixture('check/pool_ohlcv_hour.json');
  if (url.includes('/holders_chart')) return fixture('check/holders_chart_30.json');
  if (url.includes('/info')) return fixture('check/token_info.json');
  if (url.includes('/token_price/')) return fixture('check/token_price.json');
  return null;
};

const blockRule: Rule = {
  id: 'size_vs_hourly_vol_gt_0',
  feature: 'size_vs_hourly_vol',
  op: '>',
  value: 0,
  action: 'BLOCK',
  reason: 'test rule: any size relative to hourly volume',
};

let handle: DbHandle;
let llmCalls: number;
let commits: CommitRequest[];

const throwingLlm: LlmProvider = {
  name: 'throwing-mock',
  complete: () => {
    llmCalls += 1;
    throw new Error('the model must not be called');
  },
};

const deps = (over: Partial<OasisDeps> = {}): OasisDeps => ({
  db: handle.db,
  cg: new CoinGeckoClient({
    apiKey: 'test',
    clock: fakeClock(),
    fetchImpl: (async (u: string | URL) => {
      const body = route(String(u));
      return body ? jsonResponse(body) : jsonResponse({}, 404);
    }) as typeof fetch,
  }),
  config: parseConfig({ COINGECKO_API_KEY: 'test' }),
  llm: { llm: throwingLlm, models: { debate: 'd', judge: 'j' } },
  now: () => NOW,
  chain: {
    readRulebook: async () => ({
      pda: 'x',
      authority: WALLET,
      version: 2,
      rules_hash: rulebookHash([blockRule]),
      rule_count: 1,
      updated_at: NOW - 100,
    }),
  },
  commit: async (req) => {
    commits.push(req);
    return { seq: commits.length - 1, signature: `sig${commits.length}`, pda: 'pda' };
  },
  ...over,
});

beforeEach(async () => {
  handle = await openDb('memory:');
  llmCalls = 0;
  commits = [];
  await handle.db.insert(rules).values({
    id: `${WALLET}:${blockRule.id}`,
    wallet: WALLET,
    rule: blockRule,
    status: 'ACCEPTED',
    created_at: NOW - 1000,
  });
});
afterEach(async () => {
  await handle.close();
});

const input = { wallet: WALLET, token_mint: MINT, side: 'BUY' as const, size_usd: 500 };

describe('check_trade', () => {
  it('a trade that breaks a signed BLOCK rule returns BLOCK and never calls the model', async () => {
    const r = await checkTradeTool(deps(), input);
    expect(r.json).toMatchObject({
      decision: 'BLOCK',
      committed: true,
      verdict_seq: 0,
      committed_tx: 'sig1',
      rules: { status: 'verified', rulebook_version: 2 },
    });
    expect(llmCalls).toBe(0);
    expect((r.json.rules as { fired: { rule_id: string }[] }).fired[0]?.rule_id).toBe(blockRule.id);
    // The hash committed on-chain is the one stored and returned.
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({
      decision: 'BLOCK',
      rulebook_version: 2,
      horizon_secs: 86_400,
    });
    expect(commits[0]?.evidence_hash).toBe(r.json.evidence_hash);
    const [row] = await handle.db.select().from(verdicts).where(eq(verdicts.wallet, WALLET));
    expect(row).toMatchObject({ seq: 0, decision: 'BLOCK', committed_tx: 'sig1' });
    expect(r.json.attribution).toBe('Data by CoinGecko');
    expect(r.text).toMatch(/no model was called/);
  });

  it('reports a failed commit honestly and stores no verdict', async () => {
    const r = await checkTradeTool(
      deps({
        commit: async () => {
          throw new Error('devnet RPC down');
        },
      }),
      input,
    );
    expect(r.json).toMatchObject({ committed: false, verdict_seq: null, committed_tx: null });
    expect(r.json.commit_error).toMatch(/devnet RPC down/);
    expect(r.text).toMatch(/NOT committed on-chain/);
    expect(await handle.db.select().from(verdicts)).toHaveLength(0);
  });

  it('does not apply rules that do not match the signed hash', async () => {
    const r = await checkTradeTool(
      deps({
        llm: undefined,
        chain: {
          readRulebook: async () => ({
            pda: 'x',
            authority: WALLET,
            version: 1,
            rules_hash: '0'.repeat(64),
            rule_count: 1,
            updated_at: 1,
          }),
        },
      }),
      input,
    );
    expect(r.json).toMatchObject({ rules: { status: 'mismatch', applied: 0, fired: [] } });
    // No agents and no rules: never PROCEED by default.
    expect(r.json.decision).toBe('CAUTION');
  });

  it('uses only data from before the check', async () => {
    const r = await checkTradeTool(deps(), input);
    const ev = r.json.evidence as { id: string }[];
    expect(ev.length).toBeGreaterThan(0);
    const rows = await handle.db.select().from((await import('../src/db/schema.js')).evidence);
    for (const e of rows) if (e.as_of !== null) expect(e.as_of).toBeLessThanOrEqual(NOW);
  });
});
