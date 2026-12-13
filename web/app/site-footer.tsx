import Link from 'next/link';
import { CopyButton } from './connect-mcp';
import { Logo } from './logo';
import { PROGRAM_ID, SERVER_URL, explorerAddr, short } from '@/lib/env';

const REPO = 'https://github.com/AGAkodi/Oasis';
const VIDEO = 'https://youtu.be/Q5zLHrRE4k8';
// The public demo wallet (analysis and patterns) and the devnet wallet with a signed rule.
const DEMO_WALLET = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ';
const RECORD_WALLET = '2ATNJdEuoGH2PSsBjVJUUNAZmeMBfi3ZQG8cMvJtLq8M';

type FooterLink = { label: string; href: string; external?: boolean };

const COLUMNS: { title: string; links: FooterLink[] }[] = [
  {
    title: 'Product',
    links: [
      { label: 'How it works', href: '/#how' },
      { label: 'Connect the MCP', href: '/#connect' },
      { label: 'Demo wallet', href: `/record/${DEMO_WALLET}` },
      { label: 'Track record', href: `/record/${RECORD_WALLET}` },
    ],
  },
  {
    title: 'Docs',
    links: [
      { label: 'Quick start', href: '/docs#quick-start' },
      { label: 'MCP tools', href: '/docs#tools' },
      { label: 'Rules', href: '/docs#rules' },
      { label: 'On-chain program', href: '/docs#program' },
      { label: 'Limits', href: '/docs#limits' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'Source code', href: REPO, external: true },
      { label: 'Demo video', href: VIDEO, external: true },
      { label: 'Example outputs', href: `${REPO}/tree/main/docs/examples`, external: true },
      { label: 'Server health', href: `${SERVER_URL}/health`, external: true },
    ],
  },
];

function FooterAnchor({ link }: { link: FooterLink }) {
  return link.external ? (
    <a href={link.href} target="_blank" rel="noopener noreferrer">
      {link.label}
    </a>
  ) : (
    <Link href={link.href}>{link.label}</Link>
  );
}

const GitHubIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path
      fill="currentColor"
      d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
    />
  </svg>
);

const VideoIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path fill="currentColor" d="M6 4.5v7l6-3.5z" />
  </svg>
);

export function SiteFooter() {
  const mcpUrl = `${SERVER_URL}/mcp`;
  return (
    <footer className="ft">
      <div className="ft-inner">
        <div className="ft-grid">
          <div className="ft-brand">
            <Link href="/" className="ft-logo" aria-label="Oasis home">
              <Logo height={28} />
            </Link>
            <p className="ft-tag">Turn your losing trades into rules you sign on Solana</p>
            <h3 className="ft-h">Connect the MCP</h3>
            <div className="ft-url">
              <code>{mcpUrl}</code>
              <CopyButton text={mcpUrl} />
            </div>
            <p className="ft-note">
              One URL, no sign-up. Works in Claude, Cursor or any MCP client
            </p>
          </div>

          {COLUMNS.map((col) => (
            <nav className="ft-col" key={col.title} aria-label={col.title}>
              <h3 className="ft-h">{col.title}</h3>
              <ul>
                {col.links.map((l) => (
                  <li key={l.label}>
                    <FooterAnchor link={l} />
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div className="ft-col">
            <h3 className="ft-h">On-chain</h3>
            <ul>
              <li>
                <span className="ft-k">Network</span>
                Solana devnet
              </li>
              <li>
                <span className="ft-k">Program</span>
                <a href={explorerAddr(PROGRAM_ID)} target="_blank" rel="noopener noreferrer">
                  <code>{short(PROGRAM_ID)}</code>
                </a>
              </li>
            </ul>
            <div className="ft-social">
              <a href={REPO} target="_blank" rel="noopener noreferrer" aria-label="Oasis on GitHub">
                <GitHubIcon />
              </a>
              <a
                href={VIDEO}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Oasis demo video on YouTube"
              >
                <VideoIcon />
              </a>
            </div>
          </div>
        </div>

        <div className="ft-bottom">
          <p>
            © 2026 Oasis. Built for the Long Tail hackathon by CoinGecko and Superteam. Data by{' '}
            <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
              CoinGecko
            </a>
            .
          </p>
          <div className="ft-legal">
            <Link href="/docs#attribution">Attribution</Link>
            <Link href="/docs#limits">Limits</Link>
            <Link href="/docs">Docs</Link>
          </div>
        </div>
        <p className="ft-disclaimer">
          Scores, rules and verdicts are Oasis’s own analysis, not CoinGecko data or financial
          advice. Oasis never executes trades, never holds funds and never asks for a private key.
        </p>
      </div>
    </footer>
  );
}
