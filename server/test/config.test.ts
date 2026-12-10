import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig, requireKey } from '../src/config.js';

describe('parseConfig', () => {
  it('fails fast when COINGECKO_API_KEY is missing or empty', () => {
    expect(() => parseConfig({})).toThrow(ConfigError);
    expect(() => parseConfig({ COINGECKO_API_KEY: '' })).toThrow(/COINGECKO_API_KEY/);
  });

  it('applies defaults and treats empty strings as unset', () => {
    const c = parseConfig({ COINGECKO_API_KEY: 'test-key', GROQ_API_KEY: '', SOLANA_RPC_URL: '' });
    expect(c.LLM_PROVIDER).toBe('groq');
    expect(c.SOLANA_RPC_URL).toBe('https://api.devnet.solana.com');
    expect(c.GROQ_API_KEY).toBeUndefined();
  });

  it('never puts secret values in the error message', () => {
    try {
      parseConfig({ COINGECKO_API_KEY: 'test-key', SOLANA_RPC_URL: 'not a url' });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).toMatch(/SOLANA_RPC_URL/);
      expect(String(e)).not.toMatch(/test-key/);
    }
  });

  it('requireKey throws for a missing optional key', () => {
    const c = parseConfig({ COINGECKO_API_KEY: 'test-key' });
    expect(() => requireKey(c, 'GROQ_API_KEY')).toThrow(/GROQ_API_KEY/);
  });
});
