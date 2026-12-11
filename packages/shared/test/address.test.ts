import { describe, expect, it } from 'vitest';
import { isSolanaAddress, rulebookHash, type Rule } from '../src/index.js';

describe('isSolanaAddress', () => {
  it('accepts real 32-byte addresses', () => {
    expect(isSolanaAddress('CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ')).toBe(true);
    expect(isSolanaAddress('So11111111111111111111111111111111111111112')).toBe(true);
    expect(isSolanaAddress('11111111111111111111111111111111')).toBe(true);
  });
  it('rejects bad input', () => {
    expect(isSolanaAddress('0xabc')).toBe(false);
    expect(isSolanaAddress('CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSab0')).toBe(false); // 0 not base58
    expect(isSolanaAddress('CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJJ')).toBe(false); // 45 chars
    expect(isSolanaAddress('')).toBe(false);
  });
});

describe('rulebookHash', () => {
  const a: Rule = {
    id: 'a',
    feature: 'pool_age_hours',
    op: '<',
    value: 6,
    action: 'BLOCK',
    reason: 'x',
  };
  const b: Rule = { ...a, id: 'b', value: 24 };
  it('does not depend on order and changes with a definition', () => {
    expect(rulebookHash([a, b])).toBe(rulebookHash([b, a]));
    expect(rulebookHash([a, b])).not.toBe(rulebookHash([a, { ...b, action: 'CAUTION' }]));
    expect(rulebookHash([])).toMatch(/^[0-9a-f]{64}$/);
  });
});
