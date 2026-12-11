import { PublicKey } from '@solana/web3.js';
import type { CommitRequest } from '../mcp/check.js';
import { DECISION, SIDE, verdictPda, type OasisChain } from './client.js';

const NETWORK = /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Commit function for check_trade. Commits run one at a time in this process, so two checks for
 * the same wallet never race for a sequence number. A WrongSeq from another writer gets one retry
 * with a fresh sequence number. After a dropped RPC connection it first looks on-chain for the
 * verdict it tried to write (same seq, same evidence hash) and resends only if it is not there,
 * so a retry never writes a second verdict for one check.
 */
export function commitWith(oc: OasisChain) {
  let queue: Promise<unknown> = Promise.resolve();

  const send = async (req: CommitRequest, user: PublicKey, seq: number) => {
    const res = await oc.commitVerdict({
      user,
      seq,
      tokenMint: new PublicKey(req.token_mint),
      side: SIDE[req.side],
      decision: DECISION[req.decision],
      confidenceBps: req.confidence_bps,
      rulebookVersion: req.rulebook_version,
      evidenceHashHex: req.evidence_hash,
      entryPriceUsd: req.entry_price_usd,
      horizonSecs: req.horizon_secs,
    });
    return { seq, ...res };
  };

  /** The verdict at `seq` if it is this check's (matching evidence hash), with its signature. */
  const landed = async (req: CommitRequest, user: PublicKey, seq: number) => {
    const v = await oc.readVerdict(user, seq);
    if (!v || v.evidence_hash !== req.evidence_hash) return null;
    const pda = verdictPda(user, seq);
    const sigs = await oc.connection.getSignaturesForAddress(pda, { limit: 1 });
    const signature = sigs.at(-1)?.signature;
    return signature ? { seq, signature, pda: pda.toBase58() } : null;
  };

  const commitOnce = async (req: CommitRequest) => {
    const user = new PublicKey(req.wallet);
    let seq = await oc.nextSeq(user);
    try {
      return await send(req, user, seq);
    } catch (e) {
      if (/WrongSeq/.test(String(e))) {
        seq = await oc.nextSeq(user);
        return send(req, user, seq);
      }
      if (!NETWORK.test(String(e))) throw e;
      await sleep(3000);
      const found = await landed(req, user, seq);
      if (found) return found;
      return send(req, user, await oc.nextSeq(user));
    }
  };

  return (req: CommitRequest) => {
    const run = queue.then(() => commitOnce(req));
    queue = run.catch(() => undefined);
    return run;
  };
}

/**
 * Settle function for the settler. If the verdict is already settled on-chain (an earlier run
 * landed but was not stored, or a dropped connection hid the result), it returns the latest
 * transaction on that verdict instead of failing, so the DB catches up with the chain.
 */
export function settleWith(oc: OasisChain) {
  const latestSig = async (user: PublicKey, seq: number) => {
    const v = await oc.readVerdict(user, seq);
    if (!v?.settled) return null;
    const [sig] = await oc.connection.getSignaturesForAddress(verdictPda(user, seq), { limit: 1 });
    return sig?.signature ?? null;
  };
  return async (wallet: string, seq: number, outcomePriceUsd: number | null, result: number) => {
    const user = new PublicKey(wallet);
    try {
      return await oc.settleVerdict(user, seq, outcomePriceUsd, result);
    } catch (e) {
      const msg = String(e);
      if (!/AlreadySettled/.test(msg) && !NETWORK.test(msg)) throw e;
      if (NETWORK.test(msg)) await sleep(3000);
      const signature = await latestSig(user, seq);
      if (signature) return { signature };
      if (NETWORK.test(msg)) return oc.settleVerdict(user, seq, outcomePriceUsd, result);
      throw e;
    }
  };
}
