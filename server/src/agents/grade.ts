import { and, eq } from 'drizzle-orm';
import { FEATURE_KEYS, type FeatureKey } from '@oasis/shared';
import type { Db } from '../db/index.js';
import { evidence, grades, positions, snapshots } from '../db/schema.js';
import { silentLogger, type Logger } from '../log.js';
import type { StoredFeature } from '../features/snapshot.js';
import { definitionEvidence, runDebate, type DebateResult } from './debate.js';
import type { AgentModels, LlmProvider } from './llm.js';
import { PROMPT_VERSION_TAG } from './prompts.js';
import { findSimilar, type BandedPosition, type SimilarPosition } from './similar.js';
import type { EvidenceItem } from './validate.js';

export const SIMILAR_ENDPOINT = 'oasis:similar_positions';

export type Features = Record<string, StoredFeature>;

export function bandsOf(features: Features): Partial<Record<FeatureKey, string | null>> {
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, features[k]?.band ?? null]));
}

const iso = (ts: number | null) => (ts === null ? null : new Date(ts * 1000).toISOString());

/** Evidence rows describing the similar past positions (all closed before the target's entry). */
export function similarEvidenceRows(
  positionId: string,
  entryTs: number,
  similar: SimilarPosition[],
  now: number,
) {
  const known = similar.filter((s) => s.realized_pnl_usd !== null);
  const losses = known.filter((s) => (s.realized_pnl_usd as number) <= 0).length;
  const wins = known.length - losses;
  const base = {
    position_id: positionId,
    source: 'oasis',
    endpoint: SIMILAR_ENDPOINT,
    point_in_time: true,
    as_of: entryTs,
    retrieved_at: now,
  };
  const rows: (typeof evidence.$inferInsert & { key: string })[] = [
    {
      ...base,
      key: 'similar_count',
      asset: 'wallet',
      field: 'similar_count',
      value: similar.length,
      note: 'earlier positions sharing at least 3 of 5 bands, closed before this entry',
    },
  ];
  if (similar.length) {
    rows.push(
      {
        ...base,
        key: 'similar_losses',
        asset: 'wallet',
        field: 'similar_losses',
        value: losses,
        note: 'realized PnL at or below zero',
      },
      { ...base, key: 'similar_wins', asset: 'wallet', field: 'similar_wins', value: wins },
      {
        ...base,
        key: 'similar_total_pnl_usd',
        asset: 'wallet',
        field: 'similar_total_pnl_usd',
        value: known.reduce((s, x) => s + (x.realized_pnl_usd as number), 0),
      },
    );
    if (known.length) {
      rows.push({
        ...base,
        key: 'similar_loss_rate_pct',
        asset: 'wallet',
        field: 'similar_loss_rate_pct',
        value: (losses / known.length) * 100,
      });
    }
    similar.forEach((s, i) => {
      rows.push({
        ...base,
        key: `similar_${i}_pnl`,
        asset: s.token,
        field: 'similar_position_realized_pnl_usd',
        value: s.realized_pnl_usd,
        as_of: s.exit_ts,
        note: `shares bands: ${s.shared_bands.join(', ')}`,
      });
    });
  }
  return rows;
}

export interface GradeOutcome {
  position_id: string;
  verdict: string;
  partially_grounded: boolean;
  similar: number;
  grade_id: number;
  /** Evidence-check errors that led to dropped claims, prefixed by agent. Empty when fully grounded. */
  grounding_errors: string[];
}

/**
 * The JSON every agent sees: features with bands and evidence ids, the evidence list (CoinGecko or
 * Oasis-derived, with as-of times), band definitions and similar past positions. Shared by
 * autopsy grading and check_trade so both give the agents the same structure.
 */
export function debatePayload(inp: {
  position: Record<string, unknown>;
  features: Features;
  evRows: (typeof evidence.$inferSelect)[];
  similar: SimilarPosition[];
  simIds: Map<string, string>;
}) {
  const { features, evRows, similar, simIds } = inp;
  return {
    position: inp.position,
    features: Object.entries(features).map(([name, f]) => ({
      name,
      value: f.value,
      band: f.band,
      evidence_id: f.evidence_id,
      ...(f.value === null ? { missing: f.missing_reason ?? 'missing' } : {}),
    })),
    evidence: [
      ...evRows.map((r) => ({
        id: `e${r.id}`,
        field: r.field,
        value: r.value,
        as_of: iso(r.as_of),
        source: r.source === 'coingecko' ? 'CoinGecko' : 'Oasis (derived)',
        ...(r.point_in_time ? {} : { point_in_time: false }),
        ...(r.note ? { note: r.note } : {}),
      })),
      ...definitionEvidence().map((d) => ({ id: d.id, field: d.field, value: d.value })),
    ],
    similar: {
      count_evidence_id: simIds.get('similar_count'),
      ...(similar.length
        ? {
            losses_evidence_id: simIds.get('similar_losses'),
            wins_evidence_id: simIds.get('similar_wins'),
            positions: similar.map((s, i) => ({
              token: s.token,
              shared_bands: s.shared_bands,
              realized_pnl_evidence_id: simIds.get(`similar_${i}_pnl`),
            })),
          }
        : { note: 'No earlier closed positions share at least 3 bands with this entry.' }),
    },
  };
}

/** Grade one closed position (autopsy). Requires its entry snapshot. */
export async function gradePosition(
  db: Db,
  llm: LlmProvider,
  models: AgentModels,
  positionId: string,
  opts: { now?: number; log?: Logger } = {},
): Promise<GradeOutcome> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const [pos] = await db.select().from(positions).where(eq(positions.id, positionId));
  if (!pos) throw new Error(`position ${positionId} not found`);
  const [snap] = await db
    .select()
    .from(snapshots)
    .where(and(eq(snapshots.position_id, positionId), eq(snapshots.kind, 'ENTRY')));
  if (!snap) throw new Error(`position ${positionId} has no entry snapshot; run features first`);
  const features = snap.features as Features;

  // Similar past positions of the same wallet, from their own entry snapshots.
  const others = await db
    .select({ p: positions, s: snapshots })
    .from(positions)
    .innerJoin(snapshots, and(eq(snapshots.position_id, positions.id), eq(snapshots.kind, 'ENTRY')))
    .where(and(eq(positions.wallet, pos.wallet), eq(positions.status, 'CLOSED')));
  const banded = (p: typeof pos, f: Features): BandedPosition => ({
    id: p.id,
    token: p.token,
    entry_ts: p.entry_ts,
    exit_ts: p.exit_ts,
    realized_pnl_usd: p.realized_pnl_usd,
    size_usd: p.size_usd,
    bands: bandsOf(f),
  });
  const similar = findSimilar(
    banded(pos, features),
    others.map((o) => banded(o.p, o.s.features as Features)),
  );

  // Refresh the similar-position evidence for this position.
  await db
    .delete(evidence)
    .where(and(eq(evidence.position_id, positionId), eq(evidence.endpoint, SIMILAR_ENDPOINT)));
  const simRows = similarEvidenceRows(positionId, pos.entry_ts, similar, now);
  const inserted = await db
    .insert(evidence)
    .values(simRows.map(({ key: _key, ...r }) => r))
    .returning({ id: evidence.id });
  const simIds = new Map(simRows.map((r, i) => [r.key, `e${inserted[i]?.id}`]));

  // Evidence list for the agents: snapshot evidence + similar evidence + band definitions.
  const evRows = await db.select().from(evidence).where(eq(evidence.position_id, positionId));
  const items: EvidenceItem[] = [
    ...evRows.map((r) => ({
      id: `e${r.id}`,
      field: r.field,
      value: r.value as number | string | null,
      as_of: r.as_of,
    })),
    ...definitionEvidence(),
  ];
  const evMap = new Map(items.map((i) => [i.id, i]));

  const payload = debatePayload({
    position: {
      token: pos.token,
      side: 'BUY',
      note: 'Past entry by this wallet. Only data from before the entry is included.',
    },
    features,
    evRows,
    similar,
    simIds,
  });

  const debate: DebateResult = await runDebate(llm, models, {
    mode: 'autopsy',
    payload,
    evidence: evMap,
  });
  const pack = (g: DebateResult['bull'] | DebateResult['judge']) => ({
    ...g.output,
    grounding: {
      attempts: g.attempts,
      partially_grounded: g.partially_grounded,
      dropped_claims: g.dropped_claims,
      blanked_fields: g.blanked_fields,
      errors: g.errors,
    },
  });
  const [row] = await db
    .insert(grades)
    .values({
      position_id: positionId,
      bull: pack(debate.bull),
      bear: pack(debate.bear),
      judge: pack(debate.judge),
      partially_grounded: debate.partially_grounded,
      model: `debate=${debate.models.debate};judge=${debate.models.judge}`,
      prompt_version: PROMPT_VERSION_TAG,
      created_at: now,
    })
    .returning({ id: grades.id });
  (opts.log ?? silentLogger).info('graded', {
    position_id: positionId,
    verdict: debate.judge.output.verdict,
  });
  return {
    position_id: positionId,
    verdict: debate.judge.output.verdict,
    partially_grounded: debate.partially_grounded,
    similar: similar.length,
    grade_id: row?.id ?? -1,
    grounding_errors: (
      [
        ['bull', debate.bull],
        ['bear', debate.bear],
        ['judge', debate.judge],
      ] as const
    ).flatMap(([who, g]) => g.errors.map((e) => `${who}: ${e}`)),
  };
}

/** Latest grade per position. */
export async function latestGrades(db: Db, positionIds: string[]) {
  const rows = await db.select().from(grades);
  const latest = new Map<string, typeof grades.$inferSelect>();
  for (const r of rows) {
    if (!positionIds.includes(r.position_id)) continue;
    const cur = latest.get(r.position_id);
    if (!cur || r.id > cur.id) latest.set(r.position_id, r);
  }
  return latest;
}
