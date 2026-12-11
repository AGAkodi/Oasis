import { WalletLookup } from './wallet-lookup';

export default function Home() {
  return (
    <>
      <h1>Oasis</h1>
      <p className="sub">
        Oasis reviews a Solana wallet’s past swaps, turns its losing patterns into rules the trader
        signs on-chain, and checks new trades against them before they happen. Every check is
        committed on Solana devnet before its outcome is known, then settled.
      </p>
      <div className="card">
        <p>See a wallet’s track record:</p>
        <WalletLookup />
      </div>
      <p className="n">
        Rule changes are signed from links the Oasis MCP server gives you (propose_rule_change).
        Oasis never signs for you, never holds funds and never asks for a private key.
      </p>
    </>
  );
}
