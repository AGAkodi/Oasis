import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DiskCache } from '../src/coingecko/cache.js';
import { CoinGeckoClient, CoinGeckoError } from '../src/coingecko/client.js';
import { TokenBucket } from '../src/coingecko/limiter.js';
import { fakeClock, jsonResponse } from './helpers.js';

const schema = z.object({ ok: z.literal(true) });

function makeClient(
  fetchImpl: typeof fetch,
  extra: Partial<ConstructorParameters<typeof CoinGeckoClient>[0]> = {},
) {
  const clock = fakeClock(1_000_000);
  return {
    clock,
    client: new CoinGeckoClient({
      apiKey: 'test-key',
      fetchImpl,
      clock,
      limiter: new TokenBucket(400, 40, clock),
      random: () => 0.5,
      ...extra,
    }),
  };
}

describe('CoinGeckoClient', () => {
  it('sends the key as a header, never in the URL, with sorted query params', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({ ok: true }),
    );
    const { client } = makeClient(fetchImpl as unknown as typeof fetch);
    await client.get('/x', { b: 2, a: 1, skip: undefined }, schema);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://pro-api.coingecko.com/api/v3/x?a=1&b=2');
    expect(String(url)).not.toContain('test-key');
    expect((init?.headers as Record<string, string>)['x-cg-pro-api-key']).toBe('test-key');
  });

  it('retries 429 and 5xx with exponential backoff, then succeeds', async () => {
    const responses = [jsonResponse({}, 429), jsonResponse({}, 503), jsonResponse({ ok: true })];
    const fetchImpl = vi.fn(async () => responses.shift()!);
    const { client, clock } = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.get('/x', {}, schema)).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    // base 500 ms: attempt 1 = 500 + 0.5*500, attempt 2 = 1000 + 0.5*1000
    expect(clock.slept).toEqual([750, 1500]);
  });

  it('retries 408 (CoinGecko request timeout) like a 5xx', async () => {
    const responses = [jsonResponse({}, 408), jsonResponse({ ok: true })];
    const fetchImpl = vi.fn(async () => responses.shift()!);
    const { client } = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.get('/x', {}, schema)).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('honours Retry-After when longer than the backoff', async () => {
    const responses = [jsonResponse({}, 429, { 'retry-after': '3' }), jsonResponse({ ok: true })];
    const { client, clock } = makeClient((async () =>
      responses.shift()!) as unknown as typeof fetch);
    await client.get('/x', {}, schema);
    expect(clock.slept).toEqual([3000]);
  });

  it('gives up after 4 tries with a rate_limit error', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, 429));
    const { client } = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.get('/x', {}, schema)).rejects.toMatchObject({
      kind: 'rate_limit',
      status: 429,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('does not retry other 4xx errors', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'nope' }, 404));
    const { client } = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.get('/x', {}, schema)).rejects.toBeInstanceOf(CoinGeckoError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries network errors', async () => {
    let n = 0;
    const fetchImpl = vi.fn(async () => {
      if (n++ === 0) throw new Error('ECONNRESET');
      return jsonResponse({ ok: true });
    });
    const { client } = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.get('/x', {}, schema)).resolves.toEqual({ ok: true });
  });

  it('fails loudly on a shape change', async () => {
    const { client } = makeClient((async () =>
      jsonResponse({ ok: 'yes' })) as unknown as typeof fetch);
    await expect(client.get('/x', {}, schema)).rejects.toMatchObject({ kind: 'shape' });
  });

  it('serves repeat GETs from the disk cache and respects TTL and none', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oasis-cache-'));
    let now = 0;
    const cache = new DiskCache(dir, () => now);
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));
    const { client } = makeClient(fetchImpl as unknown as typeof fetch, { cache });

    await client.get('/p', {}, schema, { cache: 'permanent' });
    await client.get('/p', {}, schema, { cache: 'permanent' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await client.get('/t', {}, schema, { cache: { ttlSeconds: 10 } });
    now = 5_000;
    await client.get('/t', {}, schema, { cache: { ttlSeconds: 10 } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    now = 11_000;
    await client.get('/t', {}, schema, { cache: { ttlSeconds: 10 } });
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    await client.get('/n', {}, schema, { cache: 'none' });
    await client.get('/n', {}, schema, { cache: 'none' });
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });
});
