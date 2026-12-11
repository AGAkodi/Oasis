import { eq, sql } from 'drizzle-orm';
import type { CoinGeckoClient } from '../coingecko/client.js';
import { getWalletTrades } from '../coingecko/endpoints.js';
import type { WalletTrade } from '../coingecko/schemas.js';
import type { Db } from '../db/index.js';
import { trades, wallets } from '../db/schema.js';

export const DEFAULT_LOOKBACK_DAYS = 90;
export const MAX_LOOKBACK_DAYS = 90;

export interface SyncStats {
  wallet: string;
  from: number;
  to: number;
  fetched: number;
  anomalous: number;
  windows: number;
  pages: number;
  /** True when the page cap stopped the fetch; `from` is then where the complete span starts. */
  capped: boolean;
  /** The lookback asked for, in days (`from` may be later when capped). */
  lookback_days: number;
}

export function toTradeRow(wallet: string, t: WalletTrade): typeof trades.$inferInsert {
  const a = t.attributes;
  return {
    id: t.id,
    wallet,
    tx_hash: a.tx_hash,
    ts: Math.floor(Date.parse(a.block_timestamp) / 1000),
    kind: a.kind,
    from_token: a.from_token_address,
    to_token: a.to_token_address,
    from_amount: a.from_token_amount,
    to_amount: a.to_token_amount,
    price_from_usd: a.price_from_in_usd,
    price_to_usd: a.price_to_in_usd,
    volume_usd: a.volume_in_usd,
    pool_address: a.pool_address,
    pool_dex: a.pool_dex,
    is_anomalous: a.is_anomalous,
    raw: t,
  };
}

/**
 * Fetch the wallet's swaps for the lookback (30-day windows inside getWalletTrades), upsert them,
 * and stamp the wallet. Anomalous trades are stored (flagged) and counted; position building
 * excludes them by default.
 */
export async function syncTrades(
  db: Db,
  cg: CoinGeckoClient,
  wallet: string,
  opts: { lookbackDays?: number; now?: number } = {},
): Promise<SyncStats> {
  const days = Math.min(opts.lookbackDays ?? DEFAULT_LOOKBACK_DAYS, MAX_LOOKBACK_DAYS);
  const to = opts.now ?? Math.floor(Date.now() / 1000);
  const from = to - days * 86_400;
  const res = await getWalletTrades(cg, wallet, from, to);

  const rows = res.trades.map((t) => toTradeRow(wallet, t));
  for (let i = 0; i < rows.length; i += 200) {
    await db
      .insert(trades)
      .values(rows.slice(i, i + 200))
      .onConflictDoUpdate({
        target: trades.id,
        set: { is_anomalous: sql`excluded.is_anomalous`, raw: sql`excluded.raw` },
      });
  }

  const stats: SyncStats = {
    wallet,
    from: res.complete_from ?? from,
    to,
    fetched: rows.length,
    anomalous: rows.filter((r) => r.is_anomalous).length,
    windows: res.windows,
    pages: res.pages,
    capped: res.complete_from !== null,
    lookback_days: days,
  };
  await db
    .insert(wallets)
    .values({ address: wallet, first_seen: to, last_synced_at: to, last_sync_stats: stats })
    .onConflictDoUpdate({
      target: wallets.address,
      set: { last_synced_at: to, last_sync_stats: stats },
    });
  return stats;
}

export async function loadTrades(db: Db, wallet: string) {
  return db.select().from(trades).where(eq(trades.wallet, wallet));
}
