import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Providers } from './providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'Oasis',
  description: 'Sign your trading rulebook and see Oasis’s on-chain track record (Solana devnet).',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <header className="top">
            <Link href="/" className="brand">
              Oasis
            </Link>
            <span className="net">Solana devnet</span>
          </header>
          <main>{children}</main>
          <footer>
            <p>
              Data by{' '}
              <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
                CoinGecko
              </a>
            </p>
            <p>
              Scores, rules and verdicts are Oasis’s own analysis, not CoinGecko data or financial
              advice.
            </p>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
