/** Public settings only. The CoinGecko key never reaches the browser: all data comes from the Oasis server API. */
export const SERVER_URL = (process.env.NEXT_PUBLIC_SERVER_URL ?? 'http://localhost:3000').replace(
  /\/$/,
  '',
);
export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
export const PROGRAM_ID =
  process.env.NEXT_PUBLIC_OASIS_PROGRAM_ID ?? '57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi';

export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerAddr = (a: string) =>
  `https://explorer.solana.com/address/${a}?cluster=devnet`;

export const usd = (v: number | null | undefined) =>
  v === null || v === undefined ? 'missing' : `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`;
export const pct = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(digits)}%`;
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
