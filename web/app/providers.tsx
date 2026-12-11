'use client';

import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui';
import type { ReactNode } from 'react';
import { RPC_URL } from '@/lib/env';
import '@solana/wallet-adapter-react-ui/styles.css';

/**
 * Devnet wallet connection. Phantom, Solflare and Backpack register through the Wallet Standard,
 * so no wallet-specific adapters are needed.
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConnectionProvider endpoint={RPC_URL}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
