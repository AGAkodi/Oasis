import Link from 'next/link';
import { ConnectMcp } from './connect-mcp';
import { WalletLookup } from './wallet-lookup';
import { SERVER_URL, explorerTx } from '@/lib/env';
import { Logo, LogoMark } from './logo';

// The devnet wallet whose signed rule and verdicts the showcase below shows
const RECORD_WALLET = '2ATNJdEuoGH2PSsBjVJUUNAZmeMBfi3ZQG8cMvJtLq8M';
const MCP_URL = `${SERVER_URL}/mcp`;
// A real verdict, committed on Solana devnet on 11 Dec 2026 (docs/examples/check_trade_block.json).
const BLOCK_TX =
  '42DVk5NWBLxn1nkKbphSmqWDqkgHoy8n2jYSBdjwcmTdyQpxUR8iwHpFr7n2ozCdmhTTt5E1Jwx78aoukc9raS5f';
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;

/* A rule switch: the hero's pills read as a rule turned off, then on. */
const Switch = ({ on }: { on: boolean }) => (
  <span className={on ? 'lp-switch on' : 'lp-switch'} aria-hidden="true">
    <span className="lp-knob" />
  </span>
);

// The checks committed after the BLOCK above, same wallet, 11 Dec 2026.
const later = [
  { n: 1, t: 'Buy $50 BONK', d: 'CAUTION' },
  { n: 2, t: 'Buy $100 JUP', d: 'CAUTION' },
  { n: 3, t: 'Sell $75 WIF', d: 'CAUTION' },
  { n: 4, t: 'Buy $60 RAY', d: 'CAUTION' },
];

export default function Home() {
  return (
    <div className="landing">
      <nav className="lp-nav">
        <Link href="/" className="lp-logo" aria-label="Oasis home">
          <Logo height={44} />
        </Link>
        <div className="lp-links">
          <a href="#how">How it works</a>
          <a href="#connect">Connect</a>
          <Link href={`/record/${RECORD_WALLET}`}>Track record</Link>
          <Link href="/docs" className="lp-docs">
            Docs
          </Link>
          <a href="https://github.com/AGAkodi/Oasis" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
        </div>
      </nav>

      <section className="lp-hero">
        <h1 className="lp-title">
          <span className="lp-line">
            Turn losses
            <Switch on={false} />
          </span>
          <span className="lp-line lp-line-2">into rules</span>
          <span className="lp-line lp-line-3">
            <Switch on />
            you sign
          </span>
        </h1>
        <div className="lp-hero-foot">
          <p className="lp-lead">
            An MCP server for Solana traders. Oasis reads your real swaps, finds the setups where
            you keep losing, and checks every new trade against the rules you signed before you make
            it.
          </p>
          <div className="lp-ctas">
            <a href="#connect" className="lp-btn">
              Connect the MCP
            </a>
            <Link href={`/record/${RECORD_WALLET}`} className="lp-btn-ghost">
              See a track record
            </Link>
          </div>
        </div>
      </section>

      <section className="lp-show">
        <div className="lp-show-text">
          <h2 className="lp-h2">A guard that remembers your losses and checks every trade first</h2>
          <p className="lp-show-note">
            Your rules live in your own rulebook account on Solana. Every check is committed
            on-chain before its outcome is known, then settled, wrong calls included.
          </p>
        </div>
        <div className="lp-phone-wrap">
          <div className="lp-phone">
            <div className="lp-notch" />
            <div className="lp-screen">
              <div className="lp-app-head">
                <span className="lp-app-title">
                  <LogoMark height={16} />
                  check_trade
                </span>
                <span className="lp-mono lp-muted">devnet</span>
              </div>
              <div className="lp-app-card">
                <div className="lp-card-meta">Buy $50 JELLY / SOL</div>
                <div className="lp-verdict">BLOCK</div>
                <div className="lp-app-row">
                  <span>Rule fired</span>
                  <span className="lp-mono">pool age 0.045 h &lt; 6 h</span>
                </div>
                <div className="lp-app-row">
                  <span>Model called</span>
                  <span>No</span>
                </div>
                <a
                  className="lp-receipt"
                  href={explorerTx(BLOCK_TX)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  #0 · {short(BLOCK_TX)}
                </a>
              </div>
              <div className="lp-app-list-title">Later checks</div>
              {later.map((v) => (
                <div className="lp-app-item" key={v.n}>
                  <span className="lp-mono lp-muted">#{v.n}</span>
                  <span className="lp-item-t">{v.t}</span>
                  <span className="lp-mono lp-muted">{v.d}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="lp-how" id="how">
        <div className="lp-step">
          <span className="lp-mono lp-muted">01</span>
          <h3>Autopsy</h3>
          <p>
            Your swaps from CoinGecko, rebuilt at each entry with only the data from before it, then
            graded by Bull, Bear and Judge agents. Every number cites its evidence.
          </p>
        </div>
        <div className="lp-step">
          <span className="lp-mono lp-muted">02</span>
          <h3>Rulebook</h3>
          <p>
            The bands where you keep losing become proposed rules, each with its sample size and
            backtest. You sign the ones you accept, in your own wallet.
          </p>
        </div>
        <div className="lp-step">
          <span className="lp-mono lp-muted">03</span>
          <h3>Guard</h3>
          <p>
            Before a trade, your signed rules run first, and a BLOCK needs no model. The verdict is
            committed on Solana devnet, then settled when its horizon ends.
          </p>
        </div>
      </section>

      <section className="lp-connect" id="connect">
        <div className="lp-connect-text">
          <h2 className="lp-h2">Connect Oasis to your AI client</h2>
          <p className="lp-lead">
            One URL, no sign-up. Oasis never executes trades, never holds funds and never asks for a
            private key.
          </p>
        </div>
        <ConnectMcp url={MCP_URL} />
      </section>

      <section className="lp-lookup">
        <h3>See a wallet’s track record</h3>
        <WalletLookup />
      </section>

      <section className="lp-works">
        <h3>Setups above</h3>
        <div className="lp-marks">
          <span>Claude Code</span>
          <span>Claude</span>
          <span>Cursor</span>
          <span>Claude Desktop</span>
          <span className="lp-mono">Streamable HTTP · 5 tools · Solana devnet</span>
        </div>
      </section>
    </div>
  );
}
