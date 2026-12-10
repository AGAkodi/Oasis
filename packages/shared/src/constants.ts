/** Required on every MCP tool output (CLAUDE.md section 10). */
export const ATTRIBUTION = 'Data by CoinGecko' as const;
export const DISCLAIMER =
  "Scores and verdicts are Oasis's own analysis, not CoinGecko data or financial advice." as const;

/** Quote tokens on Solana (CLAUDE.md section 7). */
export const QUOTE_TOKENS = {
  WSOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  NATIVE_SOL: '11111111111111111111111111111111',
} as const;

export const QUOTE_TOKEN_SET: ReadonlySet<string> = new Set(Object.values(QUOTE_TOKENS));

export const SOLANA_NETWORK_ID = 'solana' as const;
