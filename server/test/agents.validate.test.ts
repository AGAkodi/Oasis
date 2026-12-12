import { describe, expect, it } from 'vitest';
import {
  checkText,
  extractNumbers,
  numberMatches,
  runGrounded,
  validateOutput,
  type EvidenceItem,
} from '../src/agents/validate.js';
import type { AgentOutput } from '../src/agents/schemas.js';

// Values taken from the real LIANG fixture features (phase 3).
const ev = new Map<string, EvidenceItem>(
  [
    { id: 'e1', field: 'ret_1h_prior', value: 22.279550024, as_of: 1796706000 },
    { id: 'e2', field: 'vol_24h_prior_usd', value: 299651.666963, as_of: 1796706000 },
    { id: 'e3', field: 'holder_count', value: 343, as_of: 1796601600 },
    { id: 'e4', field: 'size_usd', value: 1234.5, as_of: 1796709378 },
    { id: 'e5', field: 'ret_24h_prior', value: -52.04, as_of: 1796706000 },
    {
      id: 'e6',
      field: 'pool_created_at',
      value: '2026-12-03T01:07:50.000Z',
      as_of: Date.parse('2026-12-03T01:07:50Z') / 1000,
    },
    {
      id: 'def_pool_age_hours',
      field: 'pool_age_hours_bands',
      value: 'Pool age bands: under 6 h | 6 to 24 h | 1 to 7 days | over 7 days',
      as_of: null,
    },
  ].map((e) => [e.id, e as EvidenceItem]),
);

describe('extractNumbers', () => {
  it('parses money, percent, suffixes, commas and signs', () => {
    expect(
      extractNumbers('rose 22% on $1.2k volume, 1,234 holders, down -52.0%, $300K, 0.00019').map(
        (n) => n.value,
      ),
    ).toEqual([22, 1200, 1234, -52, 300000, 0.00019]);
  });

  it('ignores evidence ids, field names and addresses, but not bare numbers in words', () => {
    expect(extractNumbers('see e12 and def_pool_age_hours; ret_1h_prior and top10_pct')).toEqual(
      [],
    );
    expect(extractNumbers('token h649hRTwuLGWh68BzEq8EZqburVdLoiX8ckRcV3pump')).toEqual([]);
    expect(extractNumbers('it fell 4x within 5 minutes').map((n) => n.value)).toEqual([4, 5]);
  });
});

describe('numberMatches', () => {
  it('allows 1% or 2 significant figures, nothing looser', () => {
    expect(numberMatches(22.3, 22.279550024)).toBe(true); // within 1%
    expect(numberMatches(22, 22.279550024)).toBe(true); // 2 sig figs
    expect(numberMatches(300000, 299651.67)).toBe(true);
    expect(numberMatches(20, 22.279550024)).toBe(false); // 1 sig fig: too loose
    expect(numberMatches(25, 22.279550024)).toBe(false);
  });
});

describe('grounding validator', () => {
  it('rejects a claim with a number not in the cited evidence', () => {
    const errs = checkText('Volume in the prior day was $450k.', ['e2'], ev, 'claim 1');
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatch(/\$450k/);
  });

  it('rejects claims that use advice, prediction, guarantee or edge wording', () => {
    for (const t of [
      'This setup predicts a pump.',
      'A clear edge here.',
      'Not financial advice.',
      'I recommend buying.',
      'Guaranteed upside.',
    ])
      expect(checkText(t, [], ev, 'claim 1')[0]).toMatch(/do not use the word/);
    expect(checkText('Liquidity is thin and holders are concentrated.', [], ev, 'claim 1')).toEqual(
      [],
    );
  });

  it('rejects a true number cited to the wrong evidence', () => {
    expect(checkText('Holders were 343.', ['e1'], ev, 'c')).toHaveLength(1);
    expect(checkText('Holders were 343.', ['e3'], ev, 'c')).toEqual([]);
  });

  it('accepts a correctly rounded number', () => {
    expect(checkText('The price rose 22.3% in the hour before entry.', ['e1'], ev, 'c')).toEqual(
      [],
    );
    expect(checkText('About 22% in the hour before.', ['e1'], ev, 'c')).toEqual([]);
  });

  it('accepts $1.2k style formatting of a cited value', () => {
    expect(checkText('A $1.2k position.', ['e4'], ev, 'c')).toEqual([]);
    expect(checkText('Roughly $300k traded in the prior day.', ['e2'], ev, 'c')).toEqual([]);
  });

  it('accepts "down 52%" for a negative value and band edges from a cited definition', () => {
    expect(checkText('Price was down 52% over the prior day.', ['e5'], ev, 'c')).toEqual([]);
    expect(checkText('The pool was under 6 h old.', ['def_pool_age_hours'], ev, 'c')).toEqual([]);
  });

  it('flags numbers with no citation, unknown ids, and unsupported dates', () => {
    expect(checkText('It rose 22%.', [], ev, 'c')[0]).toMatch(/no cited evidence/);
    expect(checkText('No numbers here.', ['e99'], ev, 'c')[0]).toMatch(/unknown evidence id e99/);
    expect(checkText('Created 2026-12-03.', ['e6'], ev, 'c')).toEqual([]);
    expect(checkText('Created 2026-12-04.', ['e6'], ev, 'c')).toHaveLength(1);
  });

  it('checks each claim against its own citations', () => {
    const res = validateOutput(
      {
        claims: [
          { text: 'Holders were 343.', evidence_ids: ['e3'] },
          { text: 'Volume was $9M.', evidence_ids: ['e2'] },
        ],
      },
      ev,
    );
    expect(res.failedClaims).toEqual([1]);
  });
});

describe('runGrounded', () => {
  const out = (claims: AgentOutput['claims']): AgentOutput => ({
    stance: 's',
    claims,
    invalidation: 'i',
    confidence: 0.5,
  });
  const good = { text: 'Holders were 343.', evidence_ids: ['e3'] };
  const bad = { text: 'Holders were 900.', evidence_ids: ['e3'] };
  const v = (o: AgentOutput) => validateOutput(o, ev);
  const blank = (o: AgentOutput) => o;

  it('passes clean output on the first call', async () => {
    const r = await runGrounded(async () => out([good]), v, blank);
    expect(r).toMatchObject({ attempts: 1, partially_grounded: false });
  });

  it('retries once with the errors appended', async () => {
    const feedbacks: (string | null)[] = [];
    const r = await runGrounded(
      async (fb) => {
        feedbacks.push(fb);
        return fb ? out([good]) : out([bad]);
      },
      v,
      blank,
    );
    expect(r).toMatchObject({ attempts: 2, partially_grounded: false });
    expect(feedbacks[1]).toMatch(/"900" does not match/);
  });

  it('drops failing claims after the retry and marks partially grounded', async () => {
    let calls = 0;
    const r = await runGrounded(
      async () => {
        calls++;
        return out([good, bad]);
      },
      v,
      blank,
    );
    expect(calls).toBe(2);
    expect(r.partially_grounded).toBe(true);
    expect(r.output.claims).toEqual([good]);
    expect(r.dropped_claims).toEqual([bad]);
  });
});

describe('band edges', () => {
  it('a cited feature value also grounds the edges of its fixed bands, nothing else', async () => {
    const { checkText } = await import('../src/agents/validate.js');
    const ev = new Map([['e1', { id: 'e1', field: 'pool_age_hours', value: 0.716, as_of: null }]]);
    expect(checkText('pool was under 6 hours old (0.716 h)', ['e1'], ev, 'c')).toEqual([]);
    expect(checkText('pool was 3.4 hours old', ['e1'], ev, 'c')).toHaveLength(1);
    const other = new Map([['e2', { id: 'e2', field: 'close_usd', value: 0.5, as_of: null }]]);
    expect(checkText('under 6', ['e2'], other, 'c')).toHaveLength(1);
  });
});

describe('price move words', () => {
  // e1 ret_1h_prior +22.28%, e5 ret_24h_prior -52.04%; a flat return added for the false case.
  const flat = new Map(ev);
  flat.set('e9', { id: 'e9', field: 'ret_1h_prior', value: 0.3, as_of: 1796706000 });

  it('rejects "surged" when the cited return barely moved (the verdict #5 case)', () => {
    const errs = checkText(
      'The token had already surged sharply in the hour before.',
      ['e9'],
      flat,
      'claim 1',
    );
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatch(
      /"surged" needs a cited return of at least \+ 10%; the cited returns are 0.30%/,
    );
  });

  it('rejects a move word with no cited return', () => {
    expect(checkText('Price spiked before entry.', ['e2'], ev, 'claim 1')[0]).toMatch(
      /cites no price return/,
    );
  });

  it('accepts move words that the cited return supports, in the right direction', () => {
    expect(
      checkText('The token surged 22% in the hour before entry.', ['e1'], ev, 'claim 1'),
    ).toEqual([]);
    expect(checkText('It crashed 52% over the prior day.', ['e5'], ev, 'claim 1')).toEqual([]);
    expect(checkText('It crashed in the hour before entry.', ['e1'], ev, 'claim 1')[0]).toMatch(
      /needs a cited return of at most - 10%/,
    );
  });

  it('does not treat pump.fun style names or pool dexes as move words', () => {
    expect(
      checkText(
        'Pool on pumpswap, token h649hRTwuLGWh68BzEq8EZqburVdLoiX8ckRcV3pump.',
        [],
        ev,
        'claim 1',
      ),
    ).toEqual([]);
  });
});
