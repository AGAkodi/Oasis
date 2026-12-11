/**
 * pnpm chain:init [--smoke]
 * Run init_config once on devnet with the agent key (admin = agent = AGENT_KEYPAIR_PATH), then
 * print the config. With --smoke: commit one clearly labelled test verdict for the agent's own
 * address (a devnet test user, not a trader), read it back and read that user's rulebook.
 */
import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { canonicalJson } from '@oasis/shared';
import {
  DECISION,
  OasisChain,
  PROGRAM_ID,
  SIDE,
  configPda,
  agentKeypair,
} from '../src/chain/client.js';
import { loadConfig } from '../src/config.js';

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

const config = loadConfig();
if (!/devnet/.test(config.SOLANA_RPC_URL)) {
  console.error(`Refusing: SOLANA_RPC_URL is not a devnet endpoint (${config.SOLANA_RPC_URL}).`);
  process.exit(2);
}
const agent =
  agentKeypair(config) ??
  fail('Set AGENT_KEYPAIR_PATH or AGENT_KEYPAIR_JSON (the devnet agent key).');
const chain = new OasisChain(config.SOLANA_RPC_URL, agent);

const info = await chain.connection.getAccountInfo(PROGRAM_ID);
if (!info?.executable) {
  console.error(`Program ${PROGRAM_ID.toBase58()} is not deployed on this cluster.`);
  process.exit(1);
}
console.log(`Program ${PROGRAM_ID.toBase58()} is deployed (devnet).`);
console.log(`Agent ${agent.publicKey.toBase58()}`);

let cfg = await chain.readConfig();
if (!cfg) {
  const { signature } = await chain.initConfig(agent.publicKey);
  console.log(`init_config: ${signature}`);
  cfg = await chain.readConfig();
}
console.log(`Config ${configPda().toBase58()}: admin ${cfg?.admin}, agent ${cfg?.agent}`);

if (process.argv.includes('--smoke')) {
  const user = agent.publicKey; // devnet test user: the agent's own address
  const seq = await chain.nextSeq(user);
  const evidence = { test: true, note: 'phase-7 smoke test verdict, not a real trade check' };
  const evidenceHash = createHash('sha256').update(canonicalJson(evidence)).digest('hex');
  const res = await chain.commitVerdict({
    user,
    seq,
    tokenMint: new PublicKey('So11111111111111111111111111111111111111112'),
    side: SIDE.BUY,
    decision: DECISION.CAUTION,
    confidenceBps: 5000,
    rulebookVersion: 0,
    evidenceHashHex: evidenceHash,
    entryPriceUsd: null,
    horizonSecs: 60,
  });
  console.log(`commit_verdict seq ${seq}: ${res.signature}`);
  console.log('Read back:', await chain.readVerdict(user, seq));
  console.log('Rulebook for test user:', await chain.readRulebook(user));
  console.log(`Next seq: ${await chain.nextSeq(user)}`);
}
