import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireLock } from '../src/db/index.js';

describe('PGlite single-process lock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oasis-lock-'));

  it('refuses a second holder while the first is alive, and releases', () => {
    const path = join(dir, 'a.lock');
    const release = acquireLock(path);
    // Our own live pid holds it: a second acquire must fail.
    expect(() => acquireLock(path)).toThrow(/in use by process/);
    release();
    expect(existsSync(path)).toBe(false);
  });

  it('takes over a lock left by a dead process', () => {
    const path = join(dir, 'b.lock');
    writeFileSync(path, '999999999');
    const release = acquireLock(path);
    release();
  });
});
