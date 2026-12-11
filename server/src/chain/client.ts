/**
 * Typed client for the Oasis Anchor program on devnet (TODO phase 7).
 * The agent keypair (AGENT_KEYPAIR_PATH, devnet only) commits and settles verdicts. Users sign
 * their own rulebook from the web page; nothing here moves user funds.
 */
import { readFileSync } from 'node:fs';
// @anchor-lang/core is CommonJS: Node 22 cannot bind its named exports from ESM, so take them
// from the default export (types are imported by name, which is erased at runtime).
import anchor from '@anchor-lang/core';
import type { Program } from '@anchor-lang/core';

const { AnchorProvider, BN, Program: ProgramCtor, Wallet } = anchor;
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import idlJson from './idl/oasis.json' with { type: 'json' };
import type { Oasis } from './idl/oasis.js';

export const PROGRAM_ID = new PublicKey(idlJson.address);

export const SIDE = { BUY: 0, SELL: 1 } as const;
export const DECISION = { PROCEED: 0, CAUTION: 1, BLOCK: 2 } as const;
/** Settlement result: Oasis's own label of whether the verdict was right. */
export const RESULT = { RIGHT: 1, WRONG: 2, NEUTRAL: 3 } as const;

const u64le = (n: number | bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

export function configPda(programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from('config')], programId)[0];
}
export function rulebookPda(user: PublicKey, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from('rulebook'), user.toBuffer()], programId)[0];
}
export function counterPda(user: PublicKey, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from('counter'), user.toBuffer()], programId)[0];
}
export function verdictPda(
  user: PublicKey,
  seq: number | bigint,
  programId = PROGRAM_ID,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from('verdict'), user.toBuffer(), u64le(seq)],
    programId,
  )[0];
}

/** Hex SHA-256 (64 chars) to the 32-byte array the program stores. */
export function hashBytes(hex: string): number[] {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`expected a 64-char hex hash, got ${hex}`);
  return [...Buffer.from(hex, 'hex')];
}

/** USD price to integer nano-dollars (e9) for on-chain storage. Null stays 0 (unknown). */
export function toE9(price: number | null): InstanceType<typeof BN> {
  if (price === null || !Number.isFinite(price) || price < 0) return new BN(0);
  return new BN(BigInt(Math.round(price * 1e9)).toString());
}

/** The devnet agent key from AGENT_KEYPAIR_PATH or AGENT_KEYPAIR_JSON, or null if neither is set. */
export function agentKeypair(config: {
  AGENT_KEYPAIR_PATH?: string | undefined;
  AGENT_KEYPAIR_JSON?: string | undefined;
}): Keypair | null {
  if (config.AGENT_KEYPAIR_PATH) return loadKeypair(config.AGENT_KEYPAIR_PATH);
  if (config.AGENT_KEYPAIR_JSON) {
    const bytes = JSON.parse(config.AGENT_KEYPAIR_JSON) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(bytes));
  }
  return null;
}

export function loadKeypair(path: string): Keypair {
  const bytes = JSON.parse(readFileSync(path, 'utf8')) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(bytes));
}

export interface RulebookOnChain {
  pda: string;
  authority: string;
  version: number;
  rules_hash: string;
  rule_count: number;
  updated_at: number;
}

export interface VerdictOnChain {
  pda: string;
  user: string;
  seq: number;
  token_mint: string;
  side: number;
  decision: number;
  confidence_bps: number;
  rulebook_version: number;
  evidence_hash: string;
  entry_price_e9: string;
  horizon_secs: number;
  committed_at: number;
  settled: boolean;
  outcome_price_e9: string;
  result: number;
}

export interface CommitArgs {
  user: PublicKey;
  seq: number;
  tokenMint: PublicKey;
  side: number;
  decision: number;
  confidenceBps: number;
  rulebookVersion: number;
  evidenceHashHex: string;
  entryPriceUsd: number | null;
  horizonSecs: number;
}

export class OasisChain {
  readonly program: Program<Oasis>;
  readonly agent: Keypair;
  readonly connection: Connection;

  constructor(rpcUrl: string, agent: Keypair) {
    this.connection = new Connection(rpcUrl, 'confirmed');
    this.agent = agent;
    const provider = new AnchorProvider(this.connection, new Wallet(agent), {
      commitment: 'confirmed',
    });
    this.program = new ProgramCtor<Oasis>(idlJson as Oasis, provider);
  }

  async readRulebook(user: PublicKey): Promise<RulebookOnChain | null> {
    const pda = rulebookPda(user);
    const a = await this.program.account.rulebook.fetchNullable(pda);
    if (!a) return null;
    return {
      pda: pda.toBase58(),
      authority: a.authority.toBase58(),
      version: a.version,
      rules_hash: Buffer.from(a.rulesHash).toString('hex'),
      rule_count: a.ruleCount,
      updated_at: a.updatedAt.toNumber(),
    };
  }

  async readVerdict(user: PublicKey, seq: number): Promise<VerdictOnChain | null> {
    const pda = verdictPda(user, seq);
    const v = await this.program.account.verdict.fetchNullable(pda);
    if (!v) return null;
    return {
      pda: pda.toBase58(),
      user: v.user.toBase58(),
      seq: v.seq.toNumber(),
      token_mint: v.tokenMint.toBase58(),
      side: v.side,
      decision: v.decision,
      confidence_bps: v.confidenceBps,
      rulebook_version: v.rulebookVersion,
      evidence_hash: Buffer.from(v.evidenceHash).toString('hex'),
      entry_price_e9: v.entryPriceE9.toString(),
      horizon_secs: v.horizonSecs,
      committed_at: v.committedAt.toNumber(),
      settled: v.settled,
      outcome_price_e9: v.outcomePriceE9.toString(),
      result: v.result,
    };
  }

  /** The seq the next commit for this user must use (0 before the first commit). */
  async nextSeq(user: PublicKey): Promise<number> {
    const c = await this.program.account.counter.fetchNullable(counterPda(user));
    return c ? c.nextSeq.toNumber() : 0;
  }

  async commitVerdict(a: CommitArgs): Promise<{ signature: string; pda: string }> {
    const signature = await this.program.methods
      .commitVerdict(
        new BN(a.seq),
        a.tokenMint,
        a.side,
        a.decision,
        a.confidenceBps,
        a.rulebookVersion,
        hashBytes(a.evidenceHashHex),
        toE9(a.entryPriceUsd),
        a.horizonSecs,
      )
      .accountsPartial({
        agent: this.agent.publicKey,
        config: configPda(),
        user: a.user,
        counter: counterPda(a.user),
        verdict: verdictPda(a.user, a.seq),
      })
      .rpc();
    return { signature, pda: verdictPda(a.user, a.seq).toBase58() };
  }

  async settleVerdict(
    user: PublicKey,
    seq: number,
    outcomePriceUsd: number | null,
    result: number,
  ): Promise<{ signature: string }> {
    const signature = await this.program.methods
      .settleVerdict(new BN(seq), toE9(outcomePriceUsd), result)
      .accountsPartial({
        agent: this.agent.publicKey,
        config: configPda(),
        user,
        verdict: verdictPda(user, seq),
      })
      .rpc();
    return { signature };
  }

  /** Admin-only, once: set the agent key. Used by scripts/chain-init.ts. */
  async initConfig(agent: PublicKey): Promise<{ signature: string }> {
    const signature = await this.program.methods
      .initConfig(agent)
      .accountsPartial({ admin: this.agent.publicKey, config: configPda() })
      .rpc();
    return { signature };
  }

  async readConfig(): Promise<{ admin: string; agent: string } | null> {
    const c = await this.program.account.agentConfig.fetchNullable(configPda());
    return c ? { admin: c.admin.toBase58(), agent: c.agent.toBase58() } : null;
  }
}
