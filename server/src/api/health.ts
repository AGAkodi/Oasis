/**
 * /health (TODO.md phase 11): database, CoinGecko and Solana RPC status. Reports only ok/error and
 * a short reason, never keys, URLs with credentials or the environment. Cached for 30 seconds so
 * health probes do not spend CoinGecko calls.
 */
import { sql } from 'drizzle-orm';
import type { CoinGeckoClient } from '../coingecko/client.js';
import type { Db } from '../db/index.js';

export interface HealthDeps {
  db: Db;
  cg: CoinGeckoClient;
  /** Returns the current slot; absent when no RPC is configured. */
  rpcSlot?: () => Promise<number>;
}

type Check = { ok: boolean; error?: string; ms: number };
export interface Health {
  ok: boolean;
  db: Check;
  coingecko: Check;
  rpc: Check & { slot?: number };
  checked_at: string;
}

const TTL_MS = 30_000;
const TIMEOUT_MS = 8_000;

/** Short, key-free reason: first line only, and anything that looks like a URL or key is cut. */
export function safeReason(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return (msg.split('\n')[0] ?? '')
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[redacted]')
    .slice(0, 120);
}

async function timed<T>(
  f: () => Promise<T>,
): Promise<{ ok: boolean; value?: T; error?: string; ms: number }> {
  const t0 = Date.now();
  try {
    const value = await Promise.race([
      f(),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), TIMEOUT_MS)),
    ]);
    return { ok: true, value, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: safeReason(e), ms: Date.now() - t0 };
  }
}

export function healthChecker(deps: HealthDeps) {
  let cached: { at: number; value: Health } | null = null;
  return async (): Promise<Health> => {
    if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
    const [db, cg, rpc] = await Promise.all([
      timed(() => deps.db.execute(sql`select 1`)),
      timed(() => deps.cg.getRaw('/ping')),
      deps.rpcSlot
        ? timed(deps.rpcSlot)
        : Promise.resolve<{ ok: boolean; value?: number; error?: string; ms: number }>({
            ok: false,
            error: 'not configured',
            ms: 0,
          }),
    ]);
    const strip = <T extends { value?: unknown }>({ value: _v, ...rest }: T) => rest;
    const value: Health = {
      ok: db.ok && cg.ok && rpc.ok,
      db: strip(db),
      coingecko: strip(cg),
      rpc: { ...strip(rpc), ...(typeof rpc.value === 'number' ? { slot: rpc.value } : {}) },
      checked_at: new Date().toISOString(),
    };
    cached = { at: Date.now(), value };
    return value;
  };
}
