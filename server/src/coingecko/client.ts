import type { z } from 'zod';
import { silentLogger, type Logger } from '../log.js';
import { noCache, type CachePolicy, type HttpCache } from './cache.js';
import { realClock, TokenBucket, type Clock } from './limiter.js';

export const COINGECKO_BASE_URL = 'https://pro-api.coingecko.com/api/v3';

export type QueryValue = string | number | boolean | undefined;

export class CoinGeckoError extends Error {
  override name = 'CoinGeckoError';
  constructor(
    message: string,
    readonly status: number | null,
    readonly path: string,
    readonly kind: 'http' | 'rate_limit' | 'network' | 'shape',
  ) {
    super(message);
  }
}

export interface ClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  cache?: HttpCache;
  limiter?: TokenBucket;
  clock?: Clock;
  logger?: Logger;
  maxTries?: number;
  baseBackoffMs?: number;
  random?: () => number;
}

export interface RequestOptions {
  cache?: CachePolicy;
}

/** Thin typed REST client: rate limit, retries, disk cache, zod validation. */
export class CoinGeckoClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly cache: HttpCache;
  private readonly limiter: TokenBucket;
  private readonly clock: Clock;
  private readonly log: Logger;
  private readonly maxTries: number;
  private readonly baseBackoffMs: number;
  private readonly random: () => number;
  /** Count of network calls made (cache hits excluded). */
  calls = 0;

  constructor(opts: ClientOptions) {
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl ?? COINGECKO_BASE_URL;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.cache = opts.cache ?? noCache;
    this.clock = opts.clock ?? realClock;
    this.limiter = opts.limiter ?? new TokenBucket(400, 40, this.clock);
    this.log = opts.logger ?? silentLogger;
    this.maxTries = opts.maxTries ?? 4;
    this.baseBackoffMs = opts.baseBackoffMs ?? 500;
    this.random = opts.random ?? Math.random;
  }

  buildUrl(path: string, query: Record<string, QueryValue> = {}): string {
    const params = new URLSearchParams();
    for (const key of Object.keys(query).sort()) {
      const v = query[key];
      if (v !== undefined) params.set(key, String(v));
    }
    const qs = params.toString();
    return `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;
  }

  /** GET `path`, validate with `schema`. Throws CoinGeckoError on failure. */
  async get<S extends z.ZodType>(
    path: string,
    query: Record<string, QueryValue>,
    schema: S,
    opts: RequestOptions = {},
  ): Promise<z.infer<S>> {
    const url = this.buildUrl(path, query);
    const policy = opts.cache ?? 'none';

    if (policy !== 'none') {
      const hit = await this.cache.get(url);
      if (hit !== undefined) return this.validate(schema, hit, path);
    }

    const body = await this.fetchWithRetry(url, path);
    const parsed = this.validate(schema, body, path);
    await this.cache.set(url, body, policy);
    return parsed;
  }

  /** GET without validation, for saving raw fixtures. */
  async getRaw(path: string, query: Record<string, QueryValue> = {}): Promise<unknown> {
    return this.fetchWithRetry(this.buildUrl(path, query), path);
  }

  private validate<S extends z.ZodType>(schema: S, body: unknown, path: string): z.infer<S> {
    const result = schema.safeParse(body);
    if (!result.success) {
      const issues = result.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ');
      throw new CoinGeckoError(
        `Unexpected response shape from ${path}: ${issues}`,
        null,
        path,
        'shape',
      );
    }
    return result.data;
  }

  private async fetchWithRetry(url: string, path: string): Promise<unknown> {
    let lastError: CoinGeckoError | undefined;
    for (let attempt = 0; attempt < this.maxTries; attempt++) {
      if (attempt > 0) {
        const retryAfterMs =
          lastError && 'retryAfterMs' in lastError ? Number(lastError.retryAfterMs) : 0;
        const backoff = this.baseBackoffMs * 2 ** (attempt - 1);
        const wait = Math.max(retryAfterMs, backoff + this.random() * backoff);
        this.log.warn('coingecko retry', {
          path,
          attempt,
          wait_ms: Math.round(wait),
          status: lastError?.status,
        });
        await this.clock.sleep(wait);
      }
      await this.limiter.take();
      this.calls++;
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          headers: { 'x-cg-pro-api-key': this.apiKey, accept: 'application/json' },
        });
      } catch (e) {
        lastError = new CoinGeckoError(
          `Network error calling ${path}: ${(e as Error).message}`,
          null,
          path,
          'network',
        );
        continue;
      }
      if (res.ok) return res.json();

      const text = (await res.text().catch(() => '')).slice(0, 300);
      // 408 is CoinGecko timing out a request: transient, like a 5xx.
      if (res.status === 429 || res.status === 408 || res.status >= 500) {
        const err = new CoinGeckoError(
          res.status === 429
            ? `CoinGecko rate limit hit on ${path}`
            : `CoinGecko ${res.status} on ${path}: ${text}`,
          res.status,
          path,
          res.status === 429 ? 'rate_limit' : 'http',
        );
        const ra = Number(res.headers.get('retry-after'));
        if (Number.isFinite(ra) && ra > 0) Object.assign(err, { retryAfterMs: ra * 1000 });
        lastError = err;
        continue;
      }
      throw new CoinGeckoError(
        `CoinGecko ${res.status} on ${path}: ${text}`,
        res.status,
        path,
        'http',
      );
    }
    throw lastError ?? new CoinGeckoError(`CoinGecko call failed: ${path}`, null, path, 'network');
  }
}
