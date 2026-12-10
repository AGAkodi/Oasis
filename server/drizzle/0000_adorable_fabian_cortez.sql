CREATE TABLE "evidence" (
	"id" serial PRIMARY KEY NOT NULL,
	"position_id" text,
	"check_id" text,
	"source" text NOT NULL,
	"endpoint" text NOT NULL,
	"asset" text NOT NULL,
	"field" text NOT NULL,
	"value" jsonb,
	"as_of" bigint,
	"retrieved_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "grades" (
	"id" serial PRIMARY KEY NOT NULL,
	"position_id" text NOT NULL,
	"bull" jsonb,
	"bear" jsonb,
	"judge" jsonb,
	"partially_grounded" boolean DEFAULT false NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patterns" (
	"id" serial PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"feature" text NOT NULL,
	"band" text NOT NULL,
	"n" integer NOT NULL,
	"wins" integer NOT NULL,
	"losses" integer NOT NULL,
	"win_rate" double precision,
	"avg_pnl_usd" double precision,
	"total_pnl_usd" double precision,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pnl_crosschecks" (
	"id" serial PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"checked_at" bigint NOT NULL,
	"oasis_realized_usd" double precision NOT NULL,
	"coingecko_realized_usd" double precision,
	"diff_usd" double precision,
	"diff_pct" double precision,
	"tokens_compared" integer NOT NULL,
	"reason" text,
	"details" jsonb
);
--> statement-breakpoint
CREATE TABLE "positions" (
	"id" text PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"token" text NOT NULL,
	"pool_address" text NOT NULL,
	"entry_ts" bigint NOT NULL,
	"exit_ts" bigint,
	"entry_price_usd" double precision,
	"exit_price_usd" double precision,
	"size_usd" double precision,
	"qty" double precision NOT NULL,
	"sold_qty" double precision NOT NULL,
	"proceeds_usd" double precision,
	"realized_pnl_usd" double precision,
	"hold_minutes" double precision,
	"status" text NOT NULL,
	"entry_trade_ids" jsonb NOT NULL,
	"exit_trade_ids" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rules" (
	"id" text PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"rule" jsonb NOT NULL,
	"status" text NOT NULL,
	"backtest" jsonb,
	"onchain_version" integer,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"position_id" text NOT NULL,
	"kind" text NOT NULL,
	"ts" bigint NOT NULL,
	"features" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trades" (
	"id" text PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"tx_hash" text NOT NULL,
	"ts" bigint NOT NULL,
	"kind" text NOT NULL,
	"from_token" text NOT NULL,
	"to_token" text NOT NULL,
	"from_amount" text NOT NULL,
	"to_amount" text NOT NULL,
	"price_from_usd" text,
	"price_to_usd" text,
	"volume_usd" text,
	"pool_address" text NOT NULL,
	"pool_dex" text NOT NULL,
	"is_anomalous" boolean NOT NULL,
	"raw" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verdicts" (
	"id" serial PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"seq" bigint NOT NULL,
	"token" text NOT NULL,
	"side" text NOT NULL,
	"size_usd" double precision NOT NULL,
	"decision" text NOT NULL,
	"confidence" double precision NOT NULL,
	"rulebook_version" integer NOT NULL,
	"evidence_hash" text NOT NULL,
	"entry_price_usd" double precision,
	"horizon_hours" integer NOT NULL,
	"cost_assumption_pct" double precision,
	"committed_tx" text,
	"committed_at" bigint,
	"settled_tx" text,
	"outcome_price_usd" double precision,
	"return_pct" double precision,
	"result" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"address" text PRIMARY KEY NOT NULL,
	"first_seen" bigint NOT NULL,
	"last_synced_at" bigint,
	"opted_in_watch" boolean DEFAULT false NOT NULL,
	"last_sync_stats" jsonb
);
--> statement-breakpoint
CREATE INDEX "evidence_position_idx" ON "evidence" USING btree ("position_id");--> statement-breakpoint
CREATE INDEX "evidence_check_idx" ON "evidence" USING btree ("check_id");--> statement-breakpoint
CREATE UNIQUE INDEX "patterns_wallet_feature_band_uq" ON "patterns" USING btree ("wallet","feature","band");--> statement-breakpoint
CREATE INDEX "positions_wallet_idx" ON "positions" USING btree ("wallet","status");--> statement-breakpoint
CREATE INDEX "rules_wallet_idx" ON "rules" USING btree ("wallet","status");--> statement-breakpoint
CREATE UNIQUE INDEX "snapshots_position_kind_uq" ON "snapshots" USING btree ("position_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "trades_tx_tokens_id_uq" ON "trades" USING btree ("tx_hash","from_token","to_token","id");--> statement-breakpoint
CREATE INDEX "trades_wallet_ts_idx" ON "trades" USING btree ("wallet","ts");--> statement-breakpoint
CREATE UNIQUE INDEX "verdicts_wallet_seq_uq" ON "verdicts" USING btree ("wallet","seq");