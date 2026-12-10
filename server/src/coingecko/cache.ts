import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** `permanent` for data that cannot change (closed candles), seconds for live data, `none` to skip. */
export type CachePolicy = 'permanent' | 'none' | { ttlSeconds: number };

interface Entry {
  url: string;
  stored_at: string;
  expires_at: string | null;
  body: unknown;
}

export interface HttpCache {
  get(url: string): Promise<unknown | undefined>;
  set(url: string, body: unknown, policy: CachePolicy): Promise<void>;
}

/** Disk cache keyed by the full request URL (the API key is a header, never part of the URL). */
export class DiskCache implements HttpCache {
  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
  ) {}

  private file(url: string): string {
    return join(this.dir, createHash('sha256').update(url).digest('hex') + '.json');
  }

  async get(url: string): Promise<unknown | undefined> {
    let raw: string;
    try {
      raw = await readFile(this.file(url), 'utf8');
    } catch {
      return undefined;
    }
    const entry = JSON.parse(raw) as Entry;
    if (entry.url !== url) return undefined;
    if (entry.expires_at && Date.parse(entry.expires_at) <= this.now()) return undefined;
    return entry.body;
  }

  async set(url: string, body: unknown, policy: CachePolicy): Promise<void> {
    if (policy === 'none') return;
    const now = this.now();
    const entry: Entry = {
      url,
      stored_at: new Date(now).toISOString(),
      expires_at:
        policy === 'permanent' ? null : new Date(now + policy.ttlSeconds * 1000).toISOString(),
      body,
    };
    await mkdir(this.dir, { recursive: true });
    const target = this.file(url);
    const tmp = `${target}.${process.pid}.${now}.tmp`;
    await writeFile(tmp, JSON.stringify(entry));
    await rename(tmp, target);
  }
}

export const noCache: HttpCache = {
  get: async () => undefined,
  set: async () => {},
};
