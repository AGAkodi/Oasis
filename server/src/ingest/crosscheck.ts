import type { WalletPnlToken } from '../coingecko/schemas.js';
import type { BuildResult, PositionRecord } from './positions.js';

export const CROSSCHECK_THRESHOLD_PCT = 5;

export interface TokenDiff {
  token: string;
  symbol: string | null;
  oasis_realized_usd: number;
  coingecko_realized_usd: number | null;
  diff_usd: number | null;
  flags: string[];
}

export interface Crosscheck {
  oasis_realized_usd: number;
  coingecko_realized_usd: number | null;
  diff_usd: number | null;
  diff_pct: number | null;
  tokens_compared: number;
  over_threshold: boolean;
  reason: string | null;
  tokens: TokenDiff[];
}

/**
 * Compare Oasis's realized PnL with CoinGecko's per-token realized PnL, over the tokens where
 * Oasis has realized PnL. Explains a gap over the threshold from facts in the data only. Pure.
 */
export function crosscheckPnl(
  build: BuildResult,
  cgTokens: WalletPnlToken[],
  threshold = CROSSCHECK_THRESHOLD_PCT,
): Crosscheck {
  const realizedBy = new Map<string, number>();
  const statusBy = new Map<string, Set<string>>();
  for (const p of build.positions) {
    let st = statusBy.get(p.token);
    if (!st) statusBy.set(p.token, (st = new Set()));
    st.add(p.status);
    if (p.realized_pnl_usd !== null && (p.status === 'CLOSED' || p.status === 'PARTIAL')) {
      realizedBy.set(p.token, (realizedBy.get(p.token) ?? 0) + p.realized_pnl_usd);
    }
  }
  const unmatchedBy = new Set(build.stats.unmatched_sells.map((u) => u.token));
  const cgBy = new Map(cgTokens.filter((t) => t.network === 'solana').map((t) => [t.address, t]));

  const tokens: TokenDiff[] = [...realizedBy.entries()].map(([token, oasis]) => {
    const cg = cgBy.get(token);
    const cgVal = cg?.realized_pnl_usd == null ? null : Number(cg.realized_pnl_usd);
    const flags: string[] = [];
    if (!cg) flags.push('not in CoinGecko PnL');
    if (unmatchedBy.has(token)) flags.push('has sells with no earlier buy in the window');
    const st = statusBy.get(token);
    if (st?.has('PARTIAL') || st?.has('OPEN')) flags.push('still partly held');
    if (cg && (cg.total_buy_count > 0 || cg.total_sell_count > 0)) {
      const oasisTrades = build.positions
        .filter((p) => p.token === token)
        .reduce((s, p) => s + p.entry_trade_ids.length + p.exit_trade_ids.length, 0);
      if (oasisTrades < cg.total_buy_count + cg.total_sell_count) {
        flags.push(
          `CoinGecko counts ${cg.total_buy_count + cg.total_sell_count} trades, Oasis uses ${oasisTrades}`,
        );
      }
    }
    return {
      token,
      symbol: cg?.symbol ?? null,
      oasis_realized_usd: oasis,
      coingecko_realized_usd: cgVal,
      diff_usd: cgVal === null ? null : oasis - cgVal,
      flags,
    };
  });
  tokens.sort((a, b) => Math.abs(b.diff_usd ?? 0) - Math.abs(a.diff_usd ?? 0));

  const oasisTotal = sum(tokens.map((t) => t.oasis_realized_usd));
  const compared = tokens.filter((t) => t.coingecko_realized_usd !== null);
  const cgTotal = compared.length
    ? sum(compared.map((t) => t.coingecko_realized_usd as number))
    : null;
  const oasisCompared = sum(compared.map((t) => t.oasis_realized_usd));
  const diff = cgTotal === null ? null : oasisCompared - cgTotal;
  const pct =
    cgTotal === null || diff === null || cgTotal === 0 ? null : (diff / Math.abs(cgTotal)) * 100;
  const over = pct === null ? cgTotal === null && tokens.length > 0 : Math.abs(pct) > threshold;

  let reason: string | null = null;
  if (over) {
    const top = tokens
      .flatMap((t) => (t.diff_usd === null ? [] : [{ ...t, d: t.diff_usd }]))
      .slice(0, 3)
      .map(
        (t) =>
          `${t.symbol ?? t.token.slice(0, 6)} ${fmt(t.d)}${t.flags.length ? ` (${t.flags.join('; ')})` : ''}`,
      );
    reason = [
      `Oasis differs from CoinGecko by ${pct === null ? 'n/a' : pct.toFixed(1) + '%'}.`,
      "CoinGecko PnL covers the wallet's full history; Oasis covers the sync window only and excludes anomalous trades.",
      "Oasis pairs lots FIFO; CoinGecko's cost method is not documented in the response.",
      top.length ? `Largest gaps: ${top.join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  return {
    oasis_realized_usd: oasisTotal,
    coingecko_realized_usd: cgTotal,
    diff_usd: diff,
    diff_pct: pct,
    tokens_compared: compared.length,
    over_threshold: over,
    reason,
    tokens,
  };
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const fmt = (x: number) => `${x < 0 ? '-' : '+'}$${Math.abs(x).toFixed(2)}`;

export type { PositionRecord };
