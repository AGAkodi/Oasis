'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function WalletLookup() {
  const [w, setW] = useState('');
  const router = useRouter();
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (w.trim()) router.push(`/record/${encodeURIComponent(w.trim())}`);
      }}
    >
      <input
        type="text"
        placeholder="Solana wallet address"
        value={w}
        onChange={(e) => setW(e.target.value)}
        aria-label="Wallet address"
      />
      <button className="primary" type="submit">
        View record
      </button>
    </form>
  );
}
