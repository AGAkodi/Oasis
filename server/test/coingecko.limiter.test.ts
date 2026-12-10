import { describe, expect, it } from 'vitest';
import { TokenBucket } from '../src/coingecko/limiter.js';
import { fakeClock } from './helpers.js';

describe('TokenBucket', () => {
  it('allows a burst up to capacity, then paces at the refill rate', async () => {
    const clock = fakeClock();
    const bucket = new TokenBucket(400, 40, clock);
    for (let i = 0; i < 40; i++) await bucket.take();
    expect(clock.t).toBe(0);
    await bucket.take();
    // 1 token at 400/min = 150 ms
    expect(clock.t).toBe(150);
  });

  it('never exceeds capacity + rate in any minute (stays under the 500/min plan)', async () => {
    const clock = fakeClock();
    const bucket = new TokenBucket(400, 40, clock);
    let n = 0;
    while (clock.t < 60_000) {
      await bucket.take();
      if (clock.t <= 60_000) n++;
    }
    expect(n).toBeLessThanOrEqual(440);
    expect(n).toBeGreaterThan(400);
  });
});
