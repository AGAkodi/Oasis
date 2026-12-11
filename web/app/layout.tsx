import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Geist, Geist_Mono } from 'next/font/google';
import { Providers } from './providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'Oasis',
  description: 'Sign your trading rulebook and see Oasis’s on-chain track record (Solana devnet).',
};

const sans = Geist({ subsets: ['latin'], variable: '--font-sans' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono' });

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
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
