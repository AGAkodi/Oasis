import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { gradePosition } from '../src/agents/grade.js';
import type { ChatMessage, Completion, CompleteOptions, LlmProvider } from '../src/agents/llm.js';
import { PROMPT_VERSION_TAG } from '../src/agents/prompts.js';
import { openDb, type DbHandle } from '../src/db/index.js';
import { evidence, grades, outcomes, positions, snapshots } from '../src/db/schema.js';

/**
 * Scripted model: reads the evidence ids from the input and answers with claims that cite them.
 * The Bear's first answer invents a number, to exercise the retry. Records every prompt it sees.
 */
class ScriptedLlm implements LlmProvider {
  readonly name = 'scripted';
  seen: ChatMessage[][] = [];
  async complete<S extends z.ZodType>(
    messages: ChatMessage[],
    schema: S,
    _opts: CompleteOptions,
  ): Promise<Completion<z.infer<S>>> {
    this.seen.push(messages);
    const system = messages[0]!.content;
    const user = messages[1]!.content;
    const input = JSON.parse(user.slice(user.indexOf('INPUT:') + 6)) as {
      evidence: { id: string; field: string; value: unknown }[];
      similar: { count_evidence_id: string; losses_evidence_id?: string };
    };
    const byField = (f: string) => input.evidence.find((e) => e.field === f)!;
    const age = byField('pool_age_hours');
    const isRetry = messages.length > 2;
    let out: unknown;
    if (system.startsWith('# Bull')) {
      out = {
        stance: 'Entry had an established pool.',
        claims: [
          {
            text: `The pool was ${(age.value as number).toFixed(1)} hours old.`,
            evidence_ids: [age.id],
          },
        ],
        invalidation: 'A very young pool.',
        confidence: 0.4,
      };
    } else if (system.startsWith('# Bear')) {
      const losses = byField('similar_losses');
      const count = byField('similar_count');
      out = {
        stance: 'Repeated a losing setup.',
        claims: [
          {
            text: isRetry
              ? `You have done this ${count.value} times and lost on ${losses.value}.`
              : 'You lost on 17 of these.',
            evidence_ids: [count.id, losses.id],
          },
        ],
        invalidation: 'More wins in similar entries.',
        confidence: 0.6,
      };
    } else {
      out = {
        verdict: 'BAD_ENTRY',
        confidence: 0.55,
        deciding_evidence_ids: [input.similar.losses_evidence_id],
        reason: `Lost on ${byField('similar_losses').value} similar entries.`,
        stance: 'Bear evidence is stronger.',
        claims: [],
        invalidation: 'More similar wins.',
      };
    }
    const data = schema.parse(out);
    return { data, raw: JSON.stringify(out), model: 'scripted-model' };
  }
}

// Synthetic positions and features for one wallet (not market data).
const W = 'W';
const mk = (i: number, entry: number, exit: number, pnl: number) => ({
  id: `${W}:TOK${i}:t${i}`,
  wallet: W,
  token: `TOK${i}`,
  pool_address: `POOL${i}`,
  entry_ts: entry,
  exit_ts: exit,
  entry_price_usd: 1,
  exit_price_usd: 1,
  size_usd: 100,
  qty: 100,
  sold_qty: 100,
  proceeds_usd: 100 + pnl,
  realized_pnl_usd: pnl,
  hold_minutes: (exit - entry) / 60,
  status: 'CLOSED' as const,
  entry_trade_ids: [`t${i}`],
  exit_trade_ids: [`x${i}`],
});
const feats = (age: number) => ({
  pool_age_hours: { value: age, band: 'lt_6', evidence_id: null },
  ret_1h_prior: { value: 30, band: '10_50', evidence_id: null },
  ret_24h_prior: { value: null, band: null, evidence_id: null, missing_reason: 'no candle' },
  size_vs_hourly_vol: { value: 2, band: '1_5', evidence_id: null },
  holder_count: { value: null, band: null, evidence_id: null, missing_reason: 'none' },
});

describe('gradePosition (in-memory PGlite, scripted model)', () => {
  let h: DbHandle;
  const llm = new ScriptedLlm();
  const target = mk(9, 10_000, 11_000, -5);

  beforeAll(async () => {
    h = await openDb('memory:');
    const past = [mk(1, 1000, 2000, -10), mk(2, 3000, 4000, 20), mk(3, 5000, 6000, -30)];
    const late = mk(4, 9000, 12_000, 99); // exits after the target entry: must not be used
    for (const p of [...past, late, target]) {
      await h.db.insert(positions).values(p);
      const [row] = await h.db
        .insert(evidence)
        .values({
          position_id: p.id,
          source: 'oasis',
          endpoint: '/pools',
          asset: p.pool_address,
          field: 'pool_age_hours',
          value: 2.5,
          as_of: p.entry_ts,
          retrieved_at: p.entry_ts,
        })
        .returning({ id: evidence.id });
      const f = feats(2.5);
      f.pool_age_hours.evidence_id = `e${row!.id}` as never;
      await h.db
        .insert(snapshots)
        .values({ position_id: p.id, kind: 'ENTRY', ts: p.entry_ts, features: f });
    }
    await h.db.insert(outcomes).values({
      position_id: target.id,
      metrics: { max_adverse_pct: -77.7, sol_return_pct: 3.3 },
      computed_at: 1,
    });
  });
  afterAll(async () => h.close());

  it('grades with grounded agents and stores model and prompt version', async () => {
    const res = await gradePosition(
      h.db,
      llm,
      { debate: 'm-debate', judge: 'm-judge' },
      target.id,
      { now: 20_000 },
    );
    expect(res.verdict).toBe('BAD_ENTRY');
    expect(res.similar).toBe(3);
    expect(res.partially_grounded).toBe(false);
    const [g] = await h.db.select().from(grades);
    expect(g!.prompt_version).toBe(PROMPT_VERSION_TAG);
    // The stored model is the one that answered (the scripted provider), not the one configured.
    expect(g!.model).toBe('debate=scripted-model;judge=scripted-model');
    const bear = g!.bear as { claims: { text: string }[]; grounding: { attempts: number } };
    expect(bear.grounding.attempts).toBe(2); // first answer had an invented number
    expect(bear.claims[0]!.text).toBe('You have done this 3 times and lost on 2.');
  });

  it('never shows the agents outcome data or positions that closed after the entry', () => {
    const all = JSON.stringify(llm.seen);
    expect(all).not.toContain('max_adverse');
    expect(all).not.toContain('-77.7');
    expect(all).not.toContain('TOK4');
    // the target's own realized PnL is not in the input either
    expect(all).not.toMatch(/realized_pnl_usd":-5/);
  });
});
