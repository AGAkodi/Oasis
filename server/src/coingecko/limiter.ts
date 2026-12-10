export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/**
 * Token bucket. `ratePerMinute` tokens refill continuously; at most `capacity` can be banked.
 * With capacity 40 and 400/min, any 60 s window allows at most 440 calls, under the 500/min plan.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly ratePerMinute: number,
    private readonly capacity: number,
    private readonly clock: Clock = realClock,
  ) {
    this.tokens = capacity;
    this.last = clock.now();
  }

  private refill(): void {
    const now = this.clock.now();
    const added = ((now - this.last) * this.ratePerMinute) / 60_000;
    this.tokens = Math.min(this.capacity, this.tokens + added);
    this.last = now;
  }

  /** Resolves when one token is available. Calls are served in order. */
  take(): Promise<void> {
    const next = this.queue.then(async () => {
      this.refill();
      while (this.tokens < 1) {
        const waitMs = Math.ceil(((1 - this.tokens) * 60_000) / this.ratePerMinute);
        await this.clock.sleep(waitMs);
        this.refill();
      }
      this.tokens -= 1;
    });
    this.queue = next.catch(() => {});
    return next;
  }
}
