import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Geist, Geist_Mono } from 'next/font/google';
import { Providers } from './providers';
import './globals.css';
import { Logo } from './logo';
import { SiteFooter } from './site-footer';

// Absolute base for icon and link-preview URLs: the deployed domain, else local dev.
const SITE_URL = process.env.RAILWAY_PUBLIC_DOMAIN
  ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
  : 'http://localhost:3001';
const DESCRIPTION =
  'An MCP server for Solana traders: finds your losing patterns, turns them into rules you sign on-chain and checks every new trade against them first. Solana devnet.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'Oasis',
  description: DESCRIPTION,
  openGraph: { title: 'Oasis', description: DESCRIPTION, siteName: 'Oasis', type: 'website' },
  twitter: { card: 'summary_large_image', title: 'Oasis', description: DESCRIPTION },
};

const sans = Geist({ subsets: ['latin'], variable: '--font-sans' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono' });

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Providers>
          <header className="top">
            <Link href="/" className="brand" aria-label="Oasis home">
              <Logo height={36} />
            </Link>
            <nav className="top-nav">
              <Link href="/docs">Docs</Link>
              <span className="net">Solana devnet</span>
            </nav>
          </header>
          <main>{children}</main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
