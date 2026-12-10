import { join } from 'node:path';
import type { Config } from '../config.js';
import { createLogger } from '../log.js';
import { DiskCache, noCache } from './cache.js';
import { CoinGeckoClient } from './client.js';

export * from './cache.js';
export * from './client.js';
export * from './endpoints.js';
export * from './limiter.js';
export * from './schemas.js';

/** Client from config. Disk cache in dev only (CLAUDE.md section 7). */
export function createCoinGeckoClient(config: Config, cacheDir: string): CoinGeckoClient {
  const dev = config.NODE_ENV !== 'production';
  return new CoinGeckoClient({
    apiKey: config.COINGECKO_API_KEY,
    cache: dev ? new DiskCache(join(cacheDir, 'http')) : noCache,
    logger: createLogger({ component: 'coingecko' }),
  });
}
