import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { positions } from '../db/schema.js';
import type { PositionRecord } from './positions.js';

/** Replace a wallet's positions with a fresh build (positions are derived, trades are the source). */
export async function replacePositions(
  db: Db,
  wallet: string,
  recs: PositionRecord[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(positions).where(eq(positions.wallet, wallet));
    for (let i = 0; i < recs.length; i += 200)
      await tx.insert(positions).values(recs.slice(i, i + 200));
  });
}

export async function loadPositions(db: Db, wallet: string) {
  return db.select().from(positions).where(eq(positions.wallet, wallet));
}
