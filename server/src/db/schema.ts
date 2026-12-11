import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * One Postgres schema for every environment: PGlite (embedded Postgres) locally and in tests,
 * Supabase Postgres in production. Timestamps are unix seconds (UTC). Raw CoinGecko decimals are
 * kept as text; derived numbers are double precision.
 */
const unix = (name: string) => bigint(name, { mode: 'number' });

export const wallets = pgTable('wallets', {
  address: text('address').primaryKey(),
  first_seen: unix('first_seen').notNull(),
  last_synced_at: unix('last_synced_at'),
  opted_in_watch: boolean('opted_in_watch').notNull().default(false),
  /** Counts from the last sync (trades fetched, anomalous excluded, window). */
  last_sync_stats: jsonb('last_sync_stats'),
});

export const trades = pgTable(
  'trades',
  {
    /** CoinGecko trade id. Embeds tx hash and log index, so two swaps in one tx stay distinct. */
    id: text('id').primaryKey(),
    wallet: text('wallet').notNull(),
    tx_hash: text('tx_hash').notNull(),
    ts: unix('ts').notNull(),
    kind: text('kind').notNull(),
    from_token: text('from_token').notNull(),
    to_token: text('to_token').notNull(),
    from_amount: text('from_amount').notNull(),
    to_amount: text('to_amount').notNull(),
    price_from_usd: text('price_from_usd'),
    price_to_usd: text('price_to_usd'),
    volume_usd: text('volume_usd'),
    pool_address: text('pool_address').notNull(),
    pool_dex: text('pool_dex').notNull(),
    is_anomalous: boolean('is_anomalous').notNull(),
    raw: jsonb('raw').notNull(),
  },
  (t) => [
    uniqueIndex('trades_tx_tokens_id_uq').on(t.tx_hash, t.from_token, t.to_token, t.id),
    index('trades_wallet_ts_idx').on(t.wallet, t.ts),
  ],
);

export const positionStatus = ['OPEN', 'CLOSED', 'PARTIAL'] as const;
export type PositionStatus = (typeof positionStatus)[number];

export const positions = pgTable(
  'positions',
  {
    id: text('id').primaryKey(),
    wallet: text('wallet').notNull(),
    token: text('token').notNull(),
    pool_address: text('pool_address').notNull(),
    entry_ts: unix('entry_ts').notNull(),
    exit_ts: unix('exit_ts'),
    entry_price_usd: doublePrecision('entry_price_usd'),
    exit_price_usd: doublePrecision('exit_price_usd'),
    size_usd: doublePrecision('size_usd'),
    qty: doublePrecision('qty').notNull(),
    sold_qty: doublePrecision('sold_qty').notNull(),
    proceeds_usd: doublePrecision('proceeds_usd'),
    realized_pnl_usd: doublePrecision('realized_pnl_usd'),
    hold_minutes: doublePrecision('hold_minutes'),
    status: text('status', { enum: positionStatus }).notNull(),
    entry_trade_ids: jsonb('entry_trade_ids').$type<string[]>().notNull(),
    exit_trade_ids: jsonb('exit_trade_ids').$type<string[]>().notNull(),
  },
  (t) => [index('positions_wallet_idx').on(t.wallet, t.status)],
);

export const pnlCrosschecks = pgTable('pnl_crosschecks', {
  id: serial('id').primaryKey(),
  wallet: text('wallet').notNull(),
  checked_at: unix('checked_at').notNull(),
  oasis_realized_usd: doublePrecision('oasis_realized_usd').notNull(),
  coingecko_realized_usd: doublePrecision('coingecko_realized_usd'),
  diff_usd: doublePrecision('diff_usd'),
  diff_pct: doublePrecision('diff_pct'),
  tokens_compared: integer('tokens_compared').notNull(),
  reason: text('reason'),
  details: jsonb('details'),
});

export const evidence = pgTable(
  'evidence',
  {
    id: serial('id').primaryKey(),
    position_id: text('position_id'),
    check_id: text('check_id'),
    source: text('source').notNull(),
    endpoint: text('endpoint').notNull(),
    asset: text('asset').notNull(),
    field: text('field').notNull(),
    value: jsonb('value'),
    point_in_time: boolean('point_in_time').notNull().default(true),
    note: text('note'),
    as_of: unix('as_of'),
    retrieved_at: unix('retrieved_at').notNull(),
  },
  (t) => [
    index('evidence_position_idx').on(t.position_id),
    index('evidence_check_idx').on(t.check_id),
  ],
);

export const snapshots = pgTable(
  'snapshots',
  {
    id: serial('id').primaryKey(),
    position_id: text('position_id').notNull(),
    kind: text('kind', { enum: ['ENTRY'] }).notNull(),
    ts: unix('ts').notNull(),
    features: jsonb('features').notNull(),
  },
  (t) => [uniqueIndex('snapshots_position_kind_uq').on(t.position_id, t.kind)],
);

export const grades = pgTable('grades', {
  id: serial('id').primaryKey(),
  position_id: text('position_id').notNull(),
  bull: jsonb('bull'),
  bear: jsonb('bear'),
  judge: jsonb('judge'),
  partially_grounded: boolean('partially_grounded').notNull().default(false),
  model: text('model').notNull(),
  prompt_version: text('prompt_version').notNull(),
  created_at: unix('created_at').notNull(),
});

export const patterns = pgTable(
  'patterns',
  {
    id: serial('id').primaryKey(),
    wallet: text('wallet').notNull(),
    feature: text('feature').notNull(),
    band: text('band').notNull(),
    n: integer('n').notNull(),
    wins: integer('wins').notNull(),
    losses: integer('losses').notNull(),
    win_rate: doublePrecision('win_rate'),
    avg_pnl_usd: doublePrecision('avg_pnl_usd'),
    total_pnl_usd: doublePrecision('total_pnl_usd'),
    updated_at: unix('updated_at').notNull(),
  },
  (t) => [uniqueIndex('patterns_wallet_feature_band_uq').on(t.wallet, t.feature, t.band)],
);

export const ruleStatus = ['PROPOSED', 'ACCEPTED', 'REMOVED'] as const;

export const rules = pgTable(
  'rules',
  {
    /** `${wallet}:${rule.id}` */
    id: text('id').primaryKey(),
    wallet: text('wallet').notNull(),
    rule: jsonb('rule').notNull(),
    status: text('status', { enum: ruleStatus }).notNull(),
    backtest: jsonb('backtest'),
    onchain_version: integer('onchain_version'),
    created_at: unix('created_at').notNull(),
  },
  (t) => [index('rules_wallet_idx').on(t.wallet, t.status)],
);

export const verdicts = pgTable(
  'verdicts',
  {
    id: serial('id').primaryKey(),
    wallet: text('wallet').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    /** Links the verdict to its evidence rows (evidence.check_id). */
    check_id: text('check_id'),
    /** The hashed verdict record: fired rules, agent outputs, prompt version, models. */
    record: jsonb('record'),
    token: text('token').notNull(),
    side: text('side', { enum: ['BUY', 'SELL'] }).notNull(),
    size_usd: doublePrecision('size_usd').notNull(),
    decision: text('decision', { enum: ['PROCEED', 'CAUTION', 'BLOCK'] }).notNull(),
    confidence: doublePrecision('confidence').notNull(),
    rulebook_version: integer('rulebook_version').notNull(),
    evidence_hash: text('evidence_hash').notNull(),
    entry_price_usd: doublePrecision('entry_price_usd'),
    horizon_hours: integer('horizon_hours').notNull(),
    cost_assumption_pct: doublePrecision('cost_assumption_pct'),
    committed_tx: text('committed_tx'),
    committed_at: unix('committed_at'),
    settled_tx: text('settled_tx'),
    settled_at: unix('settled_at'),
    outcome_price_usd: doublePrecision('outcome_price_usd'),
    return_pct: doublePrecision('return_pct'),
    result: text('result'),
    created_at: unix('created_at').notNull(),
  },
  (t) => [uniqueIndex('verdicts_wallet_seq_uq').on(t.wallet, t.seq)],
);

/**
 * Outcome metrics (post-entry data, for scoring only). Kept out of `evidence` and `snapshots` so
 * nothing after the entry can be handed to the agents.
 */
export const outcomes = pgTable('outcomes', {
  position_id: text('position_id').primaryKey(),
  metrics: jsonb('metrics').notNull(),
  computed_at: unix('computed_at').notNull(),
});
