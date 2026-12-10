export class LookAheadError extends Error {
  override name = 'LookAheadError';
}

/**
 * Point-in-time guard (CLAUDE.md non-negotiable 3). `knownAt` is the moment a data point was fully
 * known: a candle's close (open + interval), a holder point's period end. Throws if that is after
 * the entry. Every entry-feature function calls this on every input it reads.
 */
export function assertBefore(knownAt: number, entryTs: number, what = 'data point'): void {
  if (!Number.isFinite(knownAt) || !Number.isFinite(entryTs)) {
    throw new LookAheadError(`assertBefore: non-finite timestamp for ${what}`);
  }
  if (knownAt > entryTs) {
    throw new LookAheadError(
      `Look-ahead: ${what} known at ${new Date(knownAt * 1000).toISOString()} is after entry ${new Date(entryTs * 1000).toISOString()}`,
    );
  }
}
