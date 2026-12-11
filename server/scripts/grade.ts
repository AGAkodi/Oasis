/**
 * pnpm grade <wallet> [--all]
 * Grade every closed position that has an entry snapshot (skips already graded ones unless --all),
 * report the partially grounded count, and save 3 example grades to docs/examples/.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq } from 'drizzle-orm';
import { ATTRIBUTION, DISCLAIMER } from '@oasis/shared';
import { gradePosition, latestGrades } from '../src/agents/grade.js';
import { createLlm } from '../src/agents/llm.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { evidence, positions, snapshots } from '../src/db/schema.js';
import { createLogger } from '../src/log.js';

const wallet = process.argv[2];
if (!wallet) {
  console.error('usage: pnpm grade <wallet> [--all]');
  process.exit(2);
}
const regradeAll = process.argv.includes('--all');
const log = createLogger({ component: 'grade' });
const config = loadConfig();
const { llm, models } = createLlm(config, log);
const { db, close, checkpoint } = await openDb(config.DATABASE_URL);

try {
  const rows = await db
    .select({ p: positions })
    .from(positions)
    .innerJoin(snapshots, and(eq(snapshots.position_id, positions.id), eq(snapshots.kind, 'ENTRY')))
    .where(and(eq(positions.wallet, wallet), eq(positions.status, 'CLOSED')));
  const ids = rows.map((r) => r.p.id);
  const existing = await latestGrades(db, ids);
  const failures: string[] = [];
  for (const id of ids) {
    if (!regradeAll && existing.has(id)) continue;
    try {
      const r = await gradePosition(db, llm, models, id, { log });
      await checkpoint();
      console.log(
        `${r.verdict.padEnd(10)} similar=${r.similar} ${r.partially_grounded ? 'partially_grounded ' : ''}${id.split(':')[1]?.slice(0, 8)}`,
      );
      for (const e of r.grounding_errors) console.log(`    dropped: ${e}`);
    } catch (e) {
      failures.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
      console.log(`FAILED ${id}: ${e instanceof Error ? e.message : String(e)}`);
      if (e instanceof Error && /daily token limit/.test(e.message)) {
        console.log(
          'Daily LLM token limit reached. Run pnpm grade again later; graded positions are kept.',
        );
        break;
      }
    }
  }

  const graded = await latestGrades(db, ids);
  const verdicts: Record<string, number> = {};
  let partial = 0;
  for (const g of graded.values()) {
    const v = (g.judge as { verdict: string }).verdict;
    verdicts[v] = (verdicts[v] ?? 0) + 1;
    if (g.partially_grounded) partial++;
  }
  console.log(
    `\nGraded ${graded.size} of ${ids.length} closed positions. Verdicts: ${JSON.stringify(verdicts)}.`,
  );
  console.log(
    `Partially grounded grades (claims dropped after retry): ${partial} of ${graded.size}.`,
  );
  if (failures.length) console.log(`Failures: ${failures.length}`);

  // Save one example per verdict where possible (up to 3).
  const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'examples');
  mkdirSync(outDir, { recursive: true });
  const picked = new Map<string, typeof graded extends Map<string, infer G> ? G : never>();
  for (const g of graded.values()) {
    const v = (g.judge as { verdict: string }).verdict;
    if (!picked.has(v)) picked.set(v, g);
  }
  for (const g of graded.values()) {
    if (picked.size >= 3) break;
    if (![...picked.values()].includes(g)) picked.set(`extra_${g.id}`, g);
  }
  let n = 0;
  for (const g of [...picked.values()].slice(0, 3)) {
    n++;
    const pos = rows.find((r) => r.p.id === g.position_id)?.p;
    const [snap] = await db
      .select()
      .from(snapshots)
      .where(eq(snapshots.position_id, g.position_id));
    const ev = await db.select().from(evidence).where(eq(evidence.position_id, g.position_id));
    writeFileSync(
      join(outDir, `grade_${n}.json`),
      JSON.stringify(
        {
          note: 'Real grade of a closed position of a public wallet (not affiliated with Oasis). Agents saw only pre-entry data.',
          wallet,
          position: pos && {
            token: pos.token,
            pool: pos.pool_address,
            entry: new Date(pos.entry_ts * 1000).toISOString(),
            size_usd: pos.size_usd,
          },
          features: snap?.features,
          evidence: ev.map((e) => ({
            id: `e${e.id}`,
            field: e.field,
            value: e.value,
            as_of: e.as_of && new Date(e.as_of * 1000).toISOString(),
            source: e.source,
            endpoint: e.endpoint,
          })),
          grade: {
            bull: g.bull,
            bear: g.bear,
            judge: g.judge,
            partially_grounded: g.partially_grounded,
            model: g.model,
            prompt_version: g.prompt_version,
          },
          attribution: ATTRIBUTION,
          disclaimer: DISCLAIMER,
        },
        null,
        2,
      ),
    );
  }
  console.log(`Saved ${n} example grades to docs/examples/.`);
} finally {
  await close();
}
