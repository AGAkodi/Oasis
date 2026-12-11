import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { Buffer } from 'buffer';

/** Anchor discriminator of `upsert_rulebook` (from the program IDL). */
export const UPSERT_RULEBOOK_DISCRIMINATOR = Uint8Array.from([196, 253, 0, 22, 14, 192, 205, 218]);

export function rulebookPda(user: PublicKey, programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [new TextEncoder().encode('rulebook'), user.toBytes()],
    programId,
  )[0];
}

/** Instruction data: discriminator, rules_hash (32 bytes), rule_count (u16 little-endian). */
export function upsertRulebookData(rulesHashHex: string, ruleCount: number): Uint8Array {
  if (!/^[0-9a-f]{64}$/.test(rulesHashHex)) throw new Error('rules hash must be 64 hex chars');
  if (!Number.isInteger(ruleCount) || ruleCount < 0 || ruleCount > 0xffff) {
    throw new Error('rule count out of range');
  }
  const data = new Uint8Array(8 + 32 + 2);
  data.set(UPSERT_RULEBOOK_DISCRIMINATOR, 0);
  for (let i = 0; i < 32; i++) data[8 + i] = parseInt(rulesHashHex.slice(i * 2, i * 2 + 2), 16);
  data[40] = ruleCount & 0xff;
  data[41] = ruleCount >> 8;
  return data;
}

/** The trader's own `upsert_rulebook` instruction. The trader signs it in their wallet. */
export function upsertRulebookIx(
  user: PublicKey,
  programId: PublicKey,
  rulesHashHex: string,
  ruleCount: number,
): TransactionInstruction {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: user, isSigner: true, isWritable: true },
      { pubkey: rulebookPda(user, programId), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(upsertRulebookData(rulesHashHex, ruleCount)),
  });
}
