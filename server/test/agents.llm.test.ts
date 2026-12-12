import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GroqProvider, parseJsonLoose } from '../src/agents/llm.js';
import { silentLogger } from '../src/log.js';

const schema = z.object({ ok: z.boolean() });
const reply = (content: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(
    status === 200 ? JSON.stringify({ choices: [{ message: { content } }], model: 'm' }) : content,
    { status, headers },
  );

describe('GroqProvider', () => {
  it('sends temperature <= 0.2, JSON mode and the model from options', async () => {
    let body: Record<string, unknown> = {};
    const p = new GroqProvider('test-key', (async (_u: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return reply('{"ok":true}');
    }) as unknown as typeof fetch);
    const r = await p.complete([{ role: 'user', content: 'x' }], schema, {
      model: 'some-model',
      temperature: 0.9,
    });
    expect(r.data).toEqual({ ok: true });
    expect(body.temperature).toBe(0.2);
    expect(body.model).toBe('some-model');
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('retries once on invalid output, then fails', async () => {
    let n = 0;
    const p = new GroqProvider(
      'k',
      (async () => {
        n++;
        return reply('{"ok":"nope"}');
      }) as unknown as typeof fetch,
      silentLogger,
    );
    await expect(p.complete([], schema, { model: 'm' })).rejects.toThrow(/schema/);
    expect(n).toBe(2);
  });

  it('waits for retry-after on 429 before the retry', async () => {
    const slept: number[] = [];
    const responses = [reply('rate limited', 429, { 'retry-after': '7' }), reply('{"ok":true}')];
    const p = new GroqProvider(
      'k',
      (async () => responses.shift()!) as unknown as typeof fetch,
      silentLogger,
      undefined,
      async (ms) => {
        slept.push(ms);
      },
    );
    await expect(p.complete([], schema, { model: 'm' })).resolves.toMatchObject({
      data: { ok: true },
    });
    expect(slept).toEqual([7250]);
  });

  it('strips code fences', () => {
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
});

describe('rate limits and output retries', () => {
  it('reads Groq "try again in" text when there is no Retry-After header', async () => {
    const { rateLimitWaitMs } = await import('../src/agents/llm.js');
    expect(rateLimitWaitMs(null, 'Please try again in 25.807499999s. Need more tokens?')).toBe(
      26058,
    );
    expect(rateLimitWaitMs(null, 'try again in 1m2.5s')).toBe(62750);
    expect(rateLimitWaitMs('3', '')).toBe(3250);
    expect(rateLimitWaitMs(null, 'no hint')).toBe(10000);
  });

  it('does not spend the retry on rate limits, and feeds schema errors back', async () => {
    const sent: { messages: { role: string; content: string }[] }[] = [];
    const responses = [
      new Response('Please try again in 1.5s.', { status: 429 }),
      new Response('Please try again in 1.5s.', { status: 429 }),
      reply('{"wrong":1}'),
      reply('{"ok":true}'),
    ];
    const p = new GroqProvider(
      'k',
      (async (_u: unknown, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)));
        return responses.shift()!;
      }) as unknown as typeof fetch,
      silentLogger,
      undefined,
      async () => {},
    );
    await expect(
      p.complete([{ role: 'user', content: 'q' }], schema, { model: 'm' }),
    ).resolves.toMatchObject({ data: { ok: true } });
    expect(sent).toHaveLength(4);
    const last = sent[3]!.messages;
    expect(last.at(-1)!.content).toMatch(/failed schema/);
    expect(last.at(-2)!.role).toBe('assistant');
  });
});

describe('requests larger than the limit', () => {
  it('detects a request that can never fit the per-minute limit', async () => {
    const { exceedsLimit } = await import('../src/agents/llm.js');
    expect(exceedsLimit('TPM: Limit 8000, Used 2000, Requested 8622. Please try again')).toBe(true);
    expect(exceedsLimit('TPM: Limit 8000, Used 5163, Requested 4622. Please try again')).toBe(
      false,
    );
    expect(exceedsLimit('no numbers')).toBe(false);
  });
});

describe('network errors', () => {
  it('backs off and resends on fetch failed without using the retry', async () => {
    const slept: number[] = [];
    let calls = 0;
    const p = new GroqProvider(
      'k',
      (async () => {
        calls++;
        if (calls <= 3) throw new TypeError('fetch failed', { cause: new Error('ECONNRESET') });
        return reply('{"ok":true}');
      }) as unknown as typeof fetch,
      silentLogger,
      undefined,
      async (ms) => {
        slept.push(ms);
      },
    );
    await expect(p.complete([], schema, { model: 'm' })).resolves.toMatchObject({
      data: { ok: true },
    });
    expect(slept).toEqual([5000, 10000, 20000]);
  });

  it('gives up after the network retry budget plus the normal retry', async () => {
    const { MAX_NET_RETRIES } = await import('../src/agents/llm.js');
    let calls = 0;
    const p = new GroqProvider(
      'k',
      (async () => {
        calls++;
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
      silentLogger,
      undefined,
      async () => {},
    );
    await expect(p.complete([], schema, { model: 'm' })).rejects.toThrow(/fetch failed/);
    expect(calls).toBe(MAX_NET_RETRIES + 2);
  });
});

describe('daily limits', () => {
  it('recognises a tokens-per-day limit, not a per-minute one', async () => {
    const { isDailyLimit } = await import('../src/agents/llm.js');
    expect(isDailyLimit('on tokens per day (TPD): Limit 200000, Used 199103')).toBe(true);
    expect(isDailyLimit('on tokens per minute (TPM): Limit 8000, Used 5163')).toBe(false);
  });
});

describe('Groq error hygiene', () => {
  it('redacts organization ids from provider error text', async () => {
    const { redactIds } = await import('../src/agents/llm.js');
    expect(redactIds('limit for org_01abcXYZ service tier')).toBe(
      'limit for org_[redacted] service tier',
    );
  });
});

describe('daily-limit fallback models', () => {
  const daily = (model: string) =>
    reply(
      `{"error":{"message":"Rate limit reached for model \`${model}\` on tokens per day (TPD): Limit 200000, Used 199900, Requested 3000."}}`,
      429,
    );

  it('moves to the next model when the asked model is spent, and names the model that answered', async () => {
    const { FallbackProvider } = await import('../src/agents/llm.js');
    const asked: string[] = [];
    const groq = new GroqProvider('k', (async (_u: unknown, init?: RequestInit) => {
      const model = String(JSON.parse(String(init?.body)).model);
      asked.push(model);
      return model === 'a'
        ? daily('a')
        : new Response(
            JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], model }),
          );
    }) as unknown as typeof fetch);
    let t = 0;
    const p = new FallbackProvider(groq, ['b', 'c'], silentLogger, () => t);
    const r = await p.complete([], schema, { model: 'a' });
    expect(r.model).toBe('b');
    expect(asked).toEqual(['a', 'b']);
    // The spent model is skipped during its cool-down, then tried again.
    await p.complete([], schema, { model: 'a' });
    expect(asked).toEqual(['a', 'b', 'b']);
    t = 2 * 60 * 60 * 1000;
    await p.complete([], schema, { model: 'a' });
    expect(asked).toEqual(['a', 'b', 'b', 'a', 'b']);
  });

  it('fails with the daily-limit message when every model is spent', async () => {
    const { FallbackProvider } = await import('../src/agents/llm.js');
    const groq = new GroqProvider('k', (async (_u: unknown, init?: RequestInit) =>
      daily(String(JSON.parse(String(init?.body)).model))) as unknown as typeof fetch);
    const p = new FallbackProvider(groq, ['b'], silentLogger);
    await expect(p.complete([], schema, { model: 'a' })).rejects.toThrow(/daily token limit/);
  });

  it('does not fall back on other errors', async () => {
    const { FallbackProvider } = await import('../src/agents/llm.js');
    const asked: string[] = [];
    const groq = new GroqProvider('k', (async (_u: unknown, init?: RequestInit) => {
      asked.push(String(JSON.parse(String(init?.body)).model));
      return reply('bad request', 400);
    }) as unknown as typeof fetch);
    await expect(
      new FallbackProvider(groq, ['b']).complete([], schema, { model: 'a' }),
    ).rejects.toThrow(/400/);
    expect(asked.every((m) => m === 'a')).toBe(true);
  });

  it('sends reasoning_effort to gpt-oss models only', async () => {
    const bodies: Record<string, unknown>[] = [];
    const groq = new GroqProvider(
      'k',
      (async (_u: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return reply('{"ok":true}');
      }) as unknown as typeof fetch,
      silentLogger,
      undefined,
      undefined,
      'low',
    );
    await groq.complete([], schema, { model: 'openai/gpt-oss-20b' });
    await groq.complete([], schema, { model: 'qwen/qwen3.8-27b' });
    expect(bodies[0]?.reasoning_effort).toBe('low');
    expect(bodies[1]?.reasoning_effort).toBeUndefined();
  });
});
