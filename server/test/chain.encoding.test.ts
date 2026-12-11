import { describe, expect, it } from 'vitest';
import anchor from '@anchor-lang/core';
import idl from '../src/chain/idl/oasis.json' with { type: 'json' };
import { rulebookPda } from '../src/chain/client.js';
import { PublicKey } from '@solana/web3.js';

// Same vector as web/test/rulebook.test.ts: the web app's hand-built instruction must equal
// what Anchor encodes from the program IDL.
const HASH = Array.from({ length: 32 }, (_, i) => i);
const EXPECTED = 'c4fd00160ec0cdda' + Buffer.from(HASH).toString('hex') + '0201';

describe('upsert_rulebook encoding (Anchor)', () => {
  it('matches the web app encoding', () => {
    const coder = new anchor.BorshInstructionCoder(idl as anchor.Idl);
    const data = coder.encode('upsert_rulebook', { rules_hash: HASH, rule_count: 258 });
    expect(data.toString('hex')).toBe(EXPECTED);
  });
  it('derives the same rulebook PDA as the web app', () => {
    const user = new PublicKey('4zrAZWPvVHvTmCZy2as7PPqma6GBpfDX65fb4186F58x');
    const [web] = PublicKey.findProgramAddressSync(
      [new TextEncoder().encode('rulebook'), user.toBytes()],
      new PublicKey('57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi'),
    );
    expect(rulebookPda(user).equals(web)).toBe(true);
  });
});
