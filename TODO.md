# TODO.md: Oasis build plan

Work top to bottom. One phase at a time. Tick boxes as you go. Stop at every GATE.
Read `CLAUDE.md` first. Target: everything through phase 12 working by 14 Dec, phase 13 done by
15 Dec 12:00 UTC.

Timeline guide:
- 10 Dec: phases 0 to 2
- 11 Dec: phases 3 and 4
- 12 Dec: phases 5 and 6
- 13 Dec: phases 7 to 9 (the settler must be running by end of day)
- 14 Dec: phases 10 to 12
- 15 Dec: phase 13, submit

---

## Phase 0: Repo and setup

- [x] Create the monorepo with the layout in `CLAUDE.md` section 6 (pnpm workspaces: `packages/shared`, `server`, `web`, `programs/oasis`).
- [x] Add `.gitignore` covering `.env*` (except `.env.example`), `node_modules`, `target`, `.anchor`, `*.keypair.json`, `server/.cache`, `.next`.
- [x] Add `.env.example` with these keys, all empty:
  ```
  COINGECKO_API_KEY=
  LLM_PROVIDER=groq
  GROQ_API_KEY=
  LLM_MODEL_DEBATE=
  LLM_MODEL_JUDGE=
  DATABASE_URL=
  SOLANA_RPC_URL=https://api.devnet.solana.com
  OASIS_PROGRAM_ID=
  AGENT_KEYPAIR_PATH=
  PUBLIC_BASE_URL=
  NEXT_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com
  NEXT_PUBLIC_OASIS_PROGRAM_ID=
  NEXT_PUBLIC_SERVER_URL=
  TELEGRAM_BOT_TOKEN=
  ```
- [x] Create `DECISIONS.md` with a header and the first entry: the date the repo was created and that all code is new from 1 Dec 2026.
- [x] Set up TypeScript strict config, ESLint, Prettier, Vitest in `server` and `packages/shared`.
- [x] Add a secret-scan step (gitleaks or a simple grep for `CG-`, `gsk_`, base58 64-byte arrays) as a pnpm script and a GitHub Action.
- [x] Install the CoinGecko Agent Skill and MCP servers (`CLAUDE.md` section 4).
- [x] Load env with a validated config module (`zod`), failing fast on missing required keys.

Acceptance: `pnpm build` and `pnpm test` pass on an empty project. The secret scan passes.

## Phase 1: CoinGecko client and Day 0 gate

- [x] Build `server/src/coingecko/client.ts`: base URL, auth header, token-bucket limiter (400 per minute), retries with backoff on 429 and 5xx, disk cache in dev keyed by URL, `zod` validation per endpoint.
- [x] Write typed wrappers for every endpoint in `CLAUDE.md` section 7:
  - [x] `getWalletTrades(address, from, to, cursor?)` with automatic cursor paging and 30-day window splitting
  - [x] `getWalletPnl(address)`
  - [x] `getPoolOhlcv(pool, timeframe, aggregate, beforeTimestamp, limit)`
  - [x] `getPool(pool)`
  - [x] `getTokenInfo(token)`
  - [x] `getHoldersChart(token, days)`
  - [x] `getTopHolders(token)`
  - [x] `getTokenPrices(tokens[])`
  - [x] `getSolPriceRange(from, to)`
- [x] Write `scripts/day0.ts` that calls every wrapper once against a real active Solana wallet and its tokens, and saves raw JSON to `server/fixtures/`.
- [x] Find a demo wallet: use `/onchain/networks/solana/tokens/{token}/top_traders` on a few active long-tail tokens and pick a public wallet with 30 to 150 swaps in the last 90 days, at least 10 closed positions, and a mix of wins and losses. Record its address in `DECISIONS.md` and label it a public wallet everywhere it appears.
- [x] GATE: Report which endpoints worked on the Analyst key, especially wallet trades and wallet PnL, plus any field that differs from `CLAUDE.md`. If wallet trades fails, propose Helius or Solana RPC swap parsing as the fallback and wait.

Acceptance: fixtures exist for every endpoint, all `zod` schemas pass on them, the demo wallet is chosen.

## Phase 2: Database, trade sync, positions, PnL

- [x] Drizzle schema and migrations for these tables (SQLite and Postgres):
  - `wallets(address PK, first_seen, last_synced_at, opted_in_watch)`
  - `trades(id PK, wallet, tx_hash, ts, kind, from_token, to_token, from_amount, to_amount, price_from_usd, price_to_usd, volume_usd, pool_address, pool_dex, is_anomalous, raw JSON)` with a unique key on `(tx_hash, from_token, to_token)`
  - `positions(id PK, wallet, token, pool_address, entry_ts, exit_ts, entry_price_usd, exit_price_usd, size_usd, qty, realized_pnl_usd, hold_minutes, status OPEN|CLOSED|PARTIAL, entry_trade_ids JSON, exit_trade_ids JSON)`
  - `evidence(id PK, position_id NULL, check_id NULL, source, endpoint, asset, field, value, as_of, retrieved_at)`
  - `snapshots(id PK, position_id, kind ENTRY, ts, features JSON)`
  - `grades(id PK, position_id, bull JSON, bear JSON, judge JSON, partially_grounded, model, prompt_version, created_at)`
  - `patterns(id PK, wallet, feature, band, n, wins, losses, win_rate, avg_pnl_usd, total_pnl_usd, updated_at)`
  - `rules(id PK, wallet, rule JSON, status PROPOSED|ACCEPTED|REMOVED, backtest JSON, onchain_version NULL, created_at)`
  - `verdicts(id PK, wallet, seq, token, side, size_usd, decision, confidence, rulebook_version, evidence_hash, entry_price_usd, horizon_hours, committed_tx, committed_at, settled_tx, outcome_price_usd, return_pct, result, created_at)`
- [x] `ingest/syncTrades.ts`: fetch the last 90 days (configurable) in 30-day windows, upsert trades, update `last_synced_at`, exclude anomalous trades by default but count them.
- [x] `ingest/positions.ts`: classify each trade as a buy or sell of a non-quote token (quote tokens: SOL, wSOL, USDC, USDT). A token-to-token swap counts as a sell of one and a buy of the other. Pair lots FIFO per token. Support partial exits.
- [x] Compute realized PnL in USD per closed position, hold time, and size in USD. Ignore open positions in pattern stats but list them.
- [x] Cross-check total realized PnL against `getWalletPnl` for the same tokens. Store the difference and the reason when it is over 5 percent.
- [x] Tests: pairing and PnL match hand-computed values on a small hand-built set taken from the real fixture.

Acceptance: running `pnpm sync <wallet>` on the demo wallet fills trades and positions, and prints closed positions, total realized PnL and the PnL cross-check.

## Phase 3: Point-in-time features and evidence

- [x] `packages/shared/bands.ts`: fixed bands.
  - `pool_age_hours`: under 6, 6 to 24, 24 to 168, over 168
  - `ret_1h_prior`: under -10%, -10 to 10%, 10 to 50%, over 50%
  - `ret_24h_prior`: under -20%, -20 to 20%, 20 to 100%, over 100%
  - `size_vs_hourly_vol`: under 1%, 1 to 5%, 5 to 20%, over 20%
  - `holder_count`: under 500, 500 to 2,000, 2,000 to 10,000, over 10,000
- [x] `features/entry.ts`: for each closed position compute, using only data with timestamp up to `entry_ts`:
  - `pool_age_hours` from `pool_created_at`
  - `ret_1h_prior`, `ret_24h_prior`, `vol_24h_prior_usd` from hourly candles with `before_timestamp = entry_ts`
  - `size_vs_hourly_vol` from size against the prior hour's volume
  - `holder_count` from the latest `holders_chart` point at or before entry (null if none)
  - `liquidity_usd`, `gt_score`, `top10_pct`, `mint_authority`, `freeze_authority` only if the entry is less than 6 hours old, otherwise null
- [x] `features/outcome.ts`: for scoring only, compute return at exit, max adverse and max favourable move during the hold, and the SOL return over the same window.
- [x] Store every value used as an `evidence` row with source, endpoint, asset, field, value, `as_of` and `retrieved_at`. Give each an id like `e12`.
- [x] Guard: a helper `assertBefore(ts, entry_ts)` used by every feature function. Any candle or point after entry throws.
- [x] Test: a fixture with a planted candle after entry must be excluded, and calling the feature code with it directly must throw.

Acceptance: every closed position of the demo wallet has an entry snapshot. Nulls are shown as missing, never filled.

## Phase 4: Agents and grounding validator

- [x] `agents/llm.ts`: one provider interface (`complete(messages, schema)`), Groq implementation, model names from env, JSON output, temperature 0.2, timeout and one retry.
- [x] `agents/similar.ts`: find up to 5 past closed positions of the same wallet that share at least 3 of the 5 bands with the target, entry earlier than the target's entry.
- [x] Prompts in `agents/prompts/` as versioned files (`bull.v1.md`, `bear.v1.md`, `judge.v1.md`):
  - Bull argues the entry was sound. Must cite evidence ids for every number.
  - Bear argues against. Must cite evidence ids and use the wallet's similar past positions ("you have done this N times and lost on M").
  - Judge returns `GOOD_ENTRY`, `BAD_ENTRY` or `UNCLEAR` for autopsies, and `PROCEED`, `CAUTION` or `BLOCK` for checks, with confidence 0 to 1, the deciding evidence ids, and a one-line reason. It must judge evidence quality, not pick the more persuasive side.
  - All prompts state that missing data must be named as missing, not guessed.
- [x] `agents/validate.ts`: the grounding validator from `CLAUDE.md` section 9.
- [x] `agents/grade.ts`: run Bull and Bear (in parallel), validate, then Judge, validate, store in `grades` with model and prompt version.
- [x] Tests: validator rejects an invented number, accepts a correctly rounded one, accepts `$1.2k` style formatting of a cited value.
- [x] Run grading on the demo wallet. Save 3 example grades to `docs/examples/` for the README.

Acceptance: every closed position has a grade. No grade contains an unvalidated number. The count of `partially_grounded` grades is reported.
(Status 2026-12-12: partly met. Grading runs and is validated, but on Groq's free tier only about 7 positions fit per day, so the demo wallet is graded in daily batches and not every position has a grade yet. Ungraded positions are shown as "not graded" and Follow the Judge counts them as skipped. See DECISIONS.md.)

## Phase 5: Patterns, rules, backtests, scoreboard

- [x] `patterns/mine.ts`: for each feature and band, count closed positions, wins (realized PnL above 0), losses, win rate, average and total PnL. Store in `patterns`.
- [x] `packages/shared/rules.ts`: rule DSL and evaluator.
  ```json
  { "id": "pool_age_hours_lt_6", "feature": "pool_age_hours", "op": "<", "value": 6,
    "action": "BLOCK", "reason": "Pool is under 6 hours old" }
  ```
  Ops: `<`, `<=`, `>`, `>=`, `between`. Actions: `BLOCK`, `CAUTION`. A rule on a null feature does not fire and says so.
- [x] `patterns/propose.ts`: a band becomes a proposed rule when n is at least 5 and win rate is at most 30 percent (both in config). Never propose below 5.
- [x] `patterns/backtest.ts`: for each rule, over the wallet's closed positions: trades skipped, losses avoided (USD), gains missed (USD), net effect (USD), n. Also the combined effect of all accepted rules together.
- [x] `patterns/scoreboard.ts`: three numbers over the same closed positions:
  - Actual: total realized PnL
  - Follow the Judge: PnL of positions graded `GOOD_ENTRY` only (others skipped)
  - Hold SOL: for each position, size in USD times SOL's return over the same hold window, summed
  Include the count of positions in each.
- [x] Tests: backtest and scoreboard match hand-computed values on a fixture.
- [x] Write a short note in `DECISIONS.md`: grading history with the Judge is only meaningful because agents see pre-entry data. List the limits (small samples, possible model knowledge of famous tokens).

Acceptance: running `pnpm analyze <wallet>` prints the top patterns with n, proposed rules with backtests, and the scoreboard.

## Phase 6: MCP server, part 1

- [x] `mcp/server.ts`: MCP server with stdio transport and Streamable HTTP transport (`/mcp`). Server name `oasis`, a version, and short instructions describing the tools.
- [x] Tool `analyze_wallet`:
  - Input: `{ wallet: string, lookback_days?: number (default 90, max 90), max_positions?: number (default 50) }`
  - Validate the address is base58 Solana.
  - Runs sync, positions, features, grades, patterns, proposals, backtests, scoreboard. Sends MCP progress notifications for each stage.
  - Reuses stored grades when nothing changed.
  - Returns JSON plus a short text summary: closed positions, scoreboard, top 3 patterns with n, proposed rules with backtests, a signing link `${PUBLIC_BASE_URL}/sign?wallet=...&add=...`, `attribution`, `disclaimer`.
- [x] Tool `get_rulebook`:
  - Input: `{ wallet: string }`
  - Returns accepted rules (from chain once phase 7 exists, from DB until then), proposed rules, backtests, on-chain version and PDA address.
- [x] Tool `propose_rule_change`:
  - Input: `{ wallet: string, add?: string[], remove?: string[] }` (rule ids)
  - Returns the signing URL with the change filled in. Never signs anything.
- [x] Clear error messages for: invalid address, wallet with no swaps, CoinGecko failure, rate limit.
- [x] Add a `server/README.md` snippet showing the Claude Desktop and Cursor config for both stdio and HTTP.
- [x] Manually test in Claude Desktop or Claude Code: "Analyze wallet <demo wallet>." Save the output to `docs/examples/analyze_wallet.json`.

Acceptance: the three tools work from a real MCP client against the demo wallet.

## Phase 7: Anchor program

- [x] Scaffold `programs/oasis` with Anchor. Record Anchor and Solana CLI versions in `DECISIONS.md`.
- [x] Accounts:
  - `AgentConfig` PDA, seeds `["config"]`: `admin: Pubkey`, `agent: Pubkey`, `bump`
  - `Rulebook` PDA, seeds `["rulebook", user]`: `authority: Pubkey`, `version: u32`, `rules_hash: [u8; 32]`, `rule_count: u16`, `updated_at: i64`, `bump`
  - `Counter` PDA, seeds `["counter", user]`: `next_seq: u64`, `bump`
  - `Verdict` PDA, seeds `["verdict", user, seq.to_le_bytes()]`: `user`, `seq: u64`, `token_mint: Pubkey`, `side: u8`, `decision: u8`, `confidence_bps: u16`, `rulebook_version: u32`, `evidence_hash: [u8; 32]`, `entry_price_e9: u64`, `horizon_secs: u32`, `committed_at: i64`, `settled: bool`, `outcome_price_e9: u64`, `result: u8`, `bump`
- [x] Instructions:
  - `init_config(agent)`: signer admin, once
  - `upsert_rulebook(rules_hash, rule_count)`: signer is the user, creates or updates their rulebook, bumps version
  - `commit_verdict(seq, token_mint, side, decision, confidence_bps, rulebook_version, evidence_hash, entry_price_e9, horizon_secs)`: signer must be the agent, `seq` must equal `counter.next_seq`, creates the counter on first use, increments after
  - `settle_verdict(seq, outcome_price_e9, result)`: signer must be the agent, only when `now >= committed_at + horizon_secs`, only once
- [x] Errors: `Unauthorized`, `WrongSeq`, `TooEarly`, `AlreadySettled`, `BadEnum`.
- [x] Emit events for each instruction.
- [x] `anchor test` covering: rulebook create and update by owner, update by someone else fails, commit in order works, skipped seq fails, non-agent commit fails, early settle fails, double settle fails.
- [x] Deploy to devnet. Run `init_config` with the agent key. Put the program ID in `.env`, `Anchor.toml` and `DECISIONS.md`.
- [x] `server/src/chain/`: typed client from the IDL with `commitVerdict`, `settleVerdict`, `readRulebook(user)`, `readVerdict(user, seq)`, `nextSeq(user)`.
- [x] `rules_hash` = SHA-256 of canonical JSON of the sorted accepted rule ids and their definitions. `get_rulebook` checks that the DB rules hash to the on-chain value and reports a mismatch.

Acceptance: program deployed on devnet, all program tests pass, the server can read a rulebook and commit a test verdict.

## Phase 8: check_trade

- [x] Tool `check_trade`:
  - Input: `{ wallet: string, token_mint: string, side: "BUY" | "SELL", size_usd: number, horizon_hours?: number (default 24, allowed 1 to 168) }`
  - Steps:
    1. Read the user's accepted rules from chain (verify against DB by hash).
    2. Fetch live features: top pool for the token, pool age, recent candles, prior moves, volume, price, liquidity, GT Score, holders, authorities. Store as evidence.
    3. Run rules in code. If a BLOCK rule fires, the decision is BLOCK and no model is called.
    4. Otherwise retrieve similar past positions and run Bull, Bear and Judge with the grounding validator.
    5. Build the verdict record, hash the evidence and record, call `commit_verdict` on devnet.
    6. Store the verdict with `committed_tx`.
    7. Return: decision, confidence, fired rules, agent summaries with cited evidence, similar past positions, `verdict_seq`, explorer link for `committed_tx`, `attribution`, `disclaimer`.
- [x] If the chain commit fails, return the verdict with `committed: false` and the error. Never claim it was committed.
- [x] Test: a trade that breaks an accepted BLOCK rule returns BLOCK and the LLM mock is never called.
- [x] Manually run 5 real checks on live tokens from the MCP client so verdicts start settling.

Acceptance: `check_trade` works end to end from an MCP client and each call has a devnet transaction.

## Phase 9: Settler and track record

- [x] `jobs/settler.ts`: every 15 minutes, find verdicts past their horizon and not settled. Fetch the current price from `getTokenPrices`, compute `return_pct`, set `result`, call `settle_verdict`, store `settled_tx`.
- [x] Result rule (config): for BUY checks, PROCEED is right if return after a 1 percent cost assumption is above 0. CAUTION and BLOCK are right if it is 0 or below. Mirror for SELL. Store the cost assumption with each verdict.
- [x] After settling, update pattern stats for that wallet if the verdict maps to a later real trade (optional, log if skipped). Skipped and logged in DECISIONS.md.
- [x] Tool `get_track_record`:
  - Input: `{ wallet?: string }`
  - Returns settled verdicts, hit rate with n, Judge-decided checks against rules-decided checks, a hold-SOL comparison over the same windows, and any gaps in `seq`.
- [x] Start the settler on the hosted server by the end of 13 Dec. Use 24-hour windows for demo checks so they settle before recording.
- [x] Rule review: flag an accepted rule for removal if its backtest over the latest positions turns negative. Surface it in `get_rulebook`.

Acceptance: at least one verdict has been committed and settled on devnet, and `get_track_record` shows it.

## Phase 10: Web app

- [x] Next.js app in `web/` with Solana wallet adapter (Phantom, Solflare, Backpack), devnet.
- [x] `/sign?wallet=...&add=...&remove=...`:
  - Fetch proposed and accepted rules plus backtests from the server API.
  - Show the rule diff with each rule's n, losses avoided, gains missed, net effect.
  - The connected wallet must match `wallet`, otherwise show an error.
  - Build and send `upsert_rulebook` with the new rules hash. Show the transaction link.
  - After confirmation, call the server to mark the rules accepted and store the on-chain version.
- [x] `/record/[wallet]`:
  - Scoreboard (actual, follow the Judge, hold SOL, with n).
  - Top patterns with n and the trades behind each.
  - Accepted rules with their on-chain version and PDA link.
  - Verdicts with decision, committed and settled transaction links, return, result, and any seq gaps.
- [x] Footer on every page: "Data by CoinGecko" following the attribution guide, and "Scores, rules and verdicts are Oasis's own analysis, not CoinGecko data or financial advice."
- [x] Server HTTP API for the web app (`/api/rules`, `/api/record`, `/api/rules/accepted`) with CORS limited to the web origin. The CoinGecko key never reaches the browser.
- [x] Clean, readable design. One accent colour. Works on mobile width.

Acceptance (met 2026-12-11 with a user-controlled wallet and a starter rule): a wallet can sign a rule change on devnet and see it reflected in `get_rulebook` and on the record page.

## Phase 11: Deploy

- [x] Deploy the server (MCP over Streamable HTTP, API, settler) to Railway with Postgres on Supabase.
- [x] Deploy the web app. Set all `NEXT_PUBLIC_*` values.
- [x] Health endpoint `/health` reporting DB, CoinGecko and RPC status (without exposing keys).
- [x] Confirm the hosted MCP URL works from Claude and Cursor.
- [x] Confirm a fresh clone runs locally from the README steps using only `.env.example` filled in by the user.

Acceptance: live MCP URL and live web URL both work for the demo wallet.

## Phase 12: Hardening and tests

- [x] All tests in `CLAUDE.md` section 11 exist and pass.
- [x] Run `analyze_wallet` on two more public wallets: one with few swaps, one very active. Fix any crash. Handle a wallet with zero swaps cleanly.
- [x] Check rate limiting holds under a full 90-day analysis.
- [x] Check every tool output and page carries attribution and the disclaimer.
- [x] Run the secret scan on the full history.
- [x] Review all UI and tool text for words like "guaranteed", "predict", "edge", "advice" and remove them.

Acceptance: green test run, no secrets, no crashes on the three test wallets.

## Phase 13: README, screenshots, demo, submission

- [ ] `README.md` with:
  - [x] One-line pitch and the problem
  - [x] What Oasis does (autopsy, rulebook, guard) and the five MCP tools
  - [ ] Live links: MCP URL, web app, program ID with explorer link, demo video
  - [x] Setup steps from a fresh clone, including Anchor build and deploy, and `.env.example`
  - [x] MCP config snippets for Claude Desktop, Claude Code and Cursor
  - [x] "How CoinGecko API is used": each endpoint and what it feeds
  - [x] "How Solana is used": wallet history in, Rulebook and Verdict PDAs out, signing, settlement
  - [x] Architecture diagram
  - [x] Limits: sample sizes, data that is current only, app-attested settlement prices, devnet only
  - [x] Statement that the project was built from 1 Dec 2026 for Long Tail, plus any reuse disclosed from `DECISIONS.md`
  - [x] CoinGecko attribution
  - [x] 2 to 4 screenshots or GIFs in `docs/screenshots/`: analyze output in Claude, the signing page, a blocked `check_trade`, the track record
- [ ] Record the 3-minute demo:
  1. 0:00 to 0:20: the problem
  2. 0:20 to 1:00: "Analyze this wallet" in Claude, patterns with counts, scoreboard
  3. 1:00 to 1:30: sign one rule, show the Rulebook account on Explorer
  4. 1:30 to 2:15: `check_trade` on a trade that breaks the rule, BLOCK, similar past losses, committed verdict link
  5. 2:15 to 2:45: track record with settled verdicts, including wrong ones
  6. 2:45 to 3:00: how CoinGecko and Solana are used
- [ ] Upload the video (YouTube, Loom or X), viewable by link.
- [ ] Make the GitHub repo public. Run the secret scan one last time.
- [ ] GATE: hand the human the repo link, live links, video link and a draft submission text for the Trading & Financial Markets listing on Superteam Earn. The human submits.

---

## Stretch (only after phase 12 passes)

- [ ] Wallet watcher: every 5 minutes for opted-in wallets, sync new trades, grade new closed positions, send a Telegram note with an inline button linking to the signing page for any new proposed rule.
- [ ] Solana Action (Blink) that returns a wallet's autopsy card and links to `/record/[wallet]`.
- [ ] Solana Agent Kit plugin wrapping `check_trade` so trading bots can call it before each swap.
