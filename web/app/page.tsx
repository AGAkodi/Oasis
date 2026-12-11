import Link from 'next/link';
import type { ReactNode } from 'react';
import { ConnectMcp } from './connect-mcp';
import { WalletLookup } from './wallet-lookup';
import { SERVER_URL, explorerTx } from '@/lib/env';

const DEMO_WALLET = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ';
const MCP_URL = `${SERVER_URL}/mcp`;
// A real verdict, committed on Solana devnet on 11 Dec 2026 (docs/examples/check_trade_block.json).
const BLOCK_TX =
  '42DVk5NWBLxn1nkKbphSmqWDqkgHoy8n2jYSBdjwcmTdyQpxUR8iwHpFr7n2ozCdmhTTt5E1Jwx78aoukc9raS5f';

/* Small line icons, drawn here (no third-party logos). */
const Icon = ({ children }: { children: ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
const IconDown = () => (
  <Icon>
    <polyline points="3,6 9,12 13,9 21,17" />
    <polyline points="15,17 21,17 21,11" />
  </Icon>
);
const IconSign = () => (
  <Icon>
    <path d="M4 20c3-1 5-4 7-8s4-7 6-7 2 3 0 6-5 5-5 7 3 1 5-1" />
    <line x1="3" y1="21" x2="21" y2="21" />
  </Icon>
);
const IconShield = () => (
  <Icon>
    <path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z" />
    <polyline points="9,12 11,14 15,10" />
  </Icon>
);
const IconCandle = () => (
  <Icon>
    <line x1="7" y1="3" x2="7" y2="21" />
    <rect x="5" y="7" width="4" height="8" rx="1" />
    <line x1="17" y1="3" x2="17" y2="21" />
    <rect x="15" y="10" width="4" height="5" rx="1" />
  </Icon>
);
const IconHash = () => (
  <Icon>
    <line x1="9" y1="4" x2="7" y2="20" />
    <line x1="17" y1="4" x2="15" y2="20" />
    <line x1="4" y1="9" x2="20" y2="9" />
    <line x1="3" y1="15" x2="19" y2="15" />
  </Icon>
);
const IconLink = () => (
  <Icon>
    <path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1" />
    <path d="M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" />
  </Icon>
);

const Pill = ({ children }: { children: ReactNode }) => (
  <span className="lp-pill" aria-hidden="true">
    <span className="lp-pill-tile">{children}</span>
  </span>
);
const Chip = ({ children, className }: { children: ReactNode; className: string }) => (
  <span className={`lp-chip ${className}`} aria-hidden="true">
    {children}
  </span>
);

const verdicts = [
  { n: 1, t: 'BUY $50 · BONK', d: 'CAUTION' },
  { n: 2, t: 'BUY $100 · JUP', d: 'CAUTION' },
  { n: 3, t: 'SELL $75 · WIF', d: 'CAUTION' },
  { n: 4, t: 'BUY $60 · RAY', d: 'CAUTION' },
];

export default function Home() {
  return (
    <div className="landing">
      <nav className="lp-nav">
        <Link href="/" className="lp-logo">
          <span className="lp-logo-mark" aria-hidden="true" />
          Oasis
        </Link>
        <div className="lp-links">
          <a href="#how">How it works</a>
          <a href="#connect">Connect</a>
          <Link href={`/record/${DEMO_WALLET}`}>Track record</Link>
          <a href="https://github.com/AGAkodi/Oasis" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
        </div>
      </nav>

      <section className="lp-hero">
        <h1 className="lp-title">
          <span className="lp-line">
            Turn losses
            <Pill>
              <IconDown />
            </Pill>
          </span>
          <span className="lp-line lp-line-2">
            <Chip className="lp-chip-a">
              <IconCandle />
            </Chip>
            into rules
            <Chip className="lp-chip-b">
              <IconHash />
            </Chip>
          </span>
          <span className="lp-line lp-line-3">
            <Pill>
              <IconSign />
            </Pill>
            you sign.
          </span>
        </h1>
        <Chip className="lp-float lp-f1">
          <IconShield />
        </Chip>
        <Chip className="lp-float lp-f2">
          <span className="lp-chip-text">n=28</span>
        </Chip>
        <Chip className="lp-float lp-f3">
          <IconLink />
        </Chip>
        <div className="lp-hero-foot">
          <p className="lp-lead">
            An MCP server for Solana traders. Oasis reads your real swaps, finds the setups where
            you keep losing, and checks every new trade against the rules you signed, before you
            make it.
          </p>
          <div className="lp-ctas">
            <a href="#connect" className="lp-btn">
              Connect the MCP
            </a>
            <Link href={`/record/${DEMO_WALLET}`} className="lp-btn-ghost">
              See a track record
            </Link>
          </div>
        </div>
      </section>

      <section className="lp-show">
        <div className="lp-show-text">
          <h2 className="lp-h2">
            A guard that remembers your losses.
            <br />— Built to check every trade before you make it.
          </h2>
          <div className="lp-intro">
            <h3>Introducing Oasis</h3>
            <p>
              Your rules live in your own rulebook account on Solana. Every check is committed
              on-chain before its outcome is known, then settled, wrong calls included.
            </p>
          </div>
        </div>
        <div className="lp-phone-wrap">
          <div className="lp-phone">
            <div className="lp-notch" />
            <div className="lp-screen">
              <div className="lp-app-head">
                <span>check_trade</span>
                <span className="lp-muted">devnet</span>
              </div>
              <div className="lp-app-card">
                <div className="lp-muted">BUY $50 · JELLY / SOL</div>
                <div className="lp-verdict">BLOCK</div>
                <div className="lp-app-row">
                  <span>Rule fired</span>
                  <span>pool age 0.045 h &lt; 6 h</span>
                </div>
                <div className="lp-app-row">
                  <span>Model called</span>
                  <span>no</span>
                </div>
                <div className="lp-app-row">
                  <span>Verdict</span>
                  <a href={explorerTx(BLOCK_TX)} target="_blank" rel="noopener noreferrer">
                    #0 on Explorer
                  </a>
                </div>
              </div>
              <div className="lp-app-list-title">Later checks</div>
              {verdicts.map((v) => (
                <div className="lp-app-item" key={v.n}>
                  <span className="lp-dot">#{v.n}</span>
                  <span className="lp-item-t">{v.t}</span>
                  <span className="lp-muted">{v.d}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="lp-how" id="how">
        <div className="lp-step">
          <span className="lp-step-n">01</span>
          <h3>Autopsy</h3>
          <p>
            Your swaps from CoinGecko, rebuilt at each entry with only the data from before it, then
            graded by Bull, Bear and Judge agents. Every number cites its evidence.
          </p>
        </div>
        <div className="lp-step">
          <span className="lp-step-n">02</span>
          <h3>Rulebook</h3>
          <p>
            The bands where you keep losing become proposed rules, each with its sample size and
            backtest. You sign the ones you accept, in your own wallet.
          </p>
        </div>
        <div className="lp-step">
          <span className="lp-step-n">03</span>
          <h3>Guard</h3>
          <p>
            Before a trade, your signed rules run first; a BLOCK needs no model. The verdict is
            committed on Solana devnet, then settled when its horizon ends.
          </p>
        </div>
      </section>

      <section className="lp-connect" id="connect">
        <div className="lp-connect-text">
          <h2 className="lp-h2">Connect Oasis to your AI client.</h2>
          <p className="lp-lead">
            One URL, no sign-up. Oasis never executes trades, never holds funds and never asks for a
            private key.
          </p>
        </div>
        <ConnectMcp url={MCP_URL} />
      </section>

      <section className="lp-lookup">
        <h3>See any wallet’s track record</h3>
        <WalletLookup />
      </section>

      <section className="lp-works">
        <h3>Works with any MCP client</h3>
        <p className="lp-muted">Streamable HTTP · five tools</p>
        <div className="lp-marks">
          <span>Claude</span>
          <span>Claude Code</span>
          <span>Cursor</span>
          <span>Claude Desktop</span>
          <span>Solana devnet</span>
          <span>Data by CoinGecko</span>
        </div>
      </section>
    </div>
  );
}
