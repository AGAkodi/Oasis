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
    expect(slept).toEqual([7000]);
  });

  it('strips code fences', () => {
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
});
