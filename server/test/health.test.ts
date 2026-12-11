import { describe, expect, it } from 'vitest';
import { safeReason } from '../src/api/health.js';

describe('health reasons never leak keys or URLs', () => {
  it('cuts URLs and long key-like tokens', () => {
    const r = safeReason(
      new Error(
        'fetch https://pro-api.coingecko.com/api/v3/ping?x_cg_pro_api_key=notarealkey_abcdefghijklmnopqrstuvwxyz failed\nstack',
      ),
    );
    expect(r).toBe('fetch [url] failed');
    expect(safeReason(new Error('bad key notarealkey_abcdefghijklmnopqrstuvwxyz123'))).toBe(
      'bad key [redacted]',
    );
  });
});
