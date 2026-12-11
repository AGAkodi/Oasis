import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { rulebookPda, upsertRulebookData, upsertRulebookIx } from '../lib/rulebook';

// Shared vector, also checked against Anchor's own coder in server/test/chain.encoding.test.ts.
export const HASH = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join('');
export const EXPECTED = 'c4fd00160ec0cdda' + HASH + '0201'; // discriminator, hash bytes 00..1f, rule_count 258 (u16 LE)

describe('upsert_rulebook encoding', () => {
  it('matches the hand-computed layout', () => {
    expect(Buffer.from(upsertRulebookData(HASH, 258)).toString('hex')).toBe(EXPECTED);
  });
  it('rejects bad input', () => {
    expect(() => upsertRulebookData('xyz', 1)).toThrow();
    expect(() => upsertRulebookData(HASH, 70_000)).toThrow();
  });
  it('signs as the user and writes the user rulebook PDA', () => {
    const program = new PublicKey('57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi');
    const user = new PublicKey('4zrAZWPvVHvTmCZy2as7PPqma6GBpfDX65fb4186F58x');
    const ix = upsertRulebookIx(user, program, HASH, 1);
    expect(ix.keys[0]).toMatchObject({ isSigner: true, isWritable: true });
    expect(ix.keys[0]?.pubkey.equals(user)).toBe(true);
    expect(ix.keys[1]?.pubkey.equals(rulebookPda(user, program))).toBe(true);
  });
});
