# DECISIONS.md

Non-obvious decisions, doc conflicts and deviations, newest last. Format: date, decision, reason.

## 2026-12-10: Repo created

- Repo created on 10 Dec 2026 (`git init` in a new, empty folder, remote `github.com/AGAkodi/Oasis`).
  All code in this repo is new, written from 1 Dec 2026 for the Long Tail hackathon. No code from
  the earlier RYO build ("Strata") has been copied. Any reused prompt or idea will be logged here.

## 2026-12-10: Doc precedence and conflicts

Order applied: `CLAUDE.md` > `TODO.md` > research brief (kept outside the repo, not committed) >
`docs/SPEC.md`. Conflicts found and how they were resolved:

1. Wallet PnL endpoint. SPEC says Enterprise only, do not use. CLAUDE.md lists it as Analyst+
   (verify), for cross-checking only. Following CLAUDE.md: wrap it, call it in Day 0, use only as a
   cross-check. Oasis computes PnL itself either way.
2. Program ID env var. SPEC `.env.example` uses `PROGRAM_ID`; TODO uses `OASIS_PROGRAM_ID` plus
   `NEXT_PUBLIC_*` keys. Following TODO.
3. `trades` schema. SPEC uses `signature UNIQUE, side, token_mint`; TODO uses `tx_hash`,
   from/to tokens and a unique key on `(tx_hash, from_token, to_token)`. Following TODO (it matches
   the CoinGecko response and handles token-to-token swaps).
4. Bands location. SPEC `config/bands.ts`; TODO `packages/shared/bands.ts`. Following TODO.
5. Snapshots. SPEC `kind ENTRY|EXIT`; TODO `kind ENTRY`. Following TODO (outcome metrics are
   computed in `features/outcome.ts` for scoring only).
6. Rule format. SPEC id `r_pool_age_lt_6h` with `reason_template`; TODO id `pool_age_hours_lt_6`
   with `reason`. Following TODO.
7. Patterns table. SPEC has no `win_rate`; TODO does. Following TODO.

## 2026-12-10: Toolchain and versions

- Node: CLAUDE.md says Node 20+. Vitest 5 requires Node `^22.12 || ^24 || >=26`, so `engines.node`
  is `>=22.12.0`. Local machine runs Node 26.13; CI uses Node 22.
- pnpm 10.34.9 (`packageManager` field).
- TypeScript pinned to 6.0.3, not 7.0.2: `typescript-eslint` 8.75.0 supports `<6.1.0` only.
- Pinned: zod 4.6.7, vitest 5.1.2, eslint 10.16.0, @eslint/js 10.0.1, typescript-eslint 8.75.0,
  prettier 3.10.2, @types/node 26.6.11, tsx 4.23.15.
- ESLint flat config with `typescript-eslint` strict preset; `no-explicit-any` is an error.
- `.env` is loaded with Node's built-in `process.loadEnvFile` (no dotenv dependency).

## 2026-12-10: Config

- Only `COINGECKO_API_KEY` is required at boot; every server path needs it. Other keys (Groq,
  models, DB, chain) are optional at boot and checked with `requireKey()` where used, so early
  phases run before those keys exist. Config errors name the key, never its value.
- Server tests import `@oasis/shared` from source through a Vitest alias, so `pnpm test` works on a
  fresh clone without building first.

## 2026-12-10: Secret scan

- `scripts/secret-scan.mjs` (no dependency) instead of gitleaks, run by `pnpm secret-scan` and in
  the `ci` GitHub Action (working tree and full history). Flags CoinGecko `CG-`, Groq `gsk_`,
  `sk-`, GitHub, Telegram tokens, PEM keys, 64-byte JSON arrays (Solana keypairs), and base58
  64-byte strings only next to a key-like word, because Solana tx signatures have the same shape
  and appear in real fixtures. Also fails if `.env` or a keypair file is tracked. Verified by
  planting a fake key and a 64-number array (both caught) and an ignored `.env` (not scanned).

## 2026-12-10: Tooling not yet available

- CoinGecko Agent Skill and MCP servers were not installed at start. Commands given to the human.
  On this machine PowerShell blocks `npx.ps1`; use `npx.cmd`.
- Anchor and Solana CLIs are not installed. Windows; WSL Ubuntu is available and will be used for
  Anchor in phase 7.
- `web/` and `programs/oasis/` are placeholder packages until phases 10 and 7.

## 2026-12-10: CoinGecko tooling install

- CoinGecko Agent Skill installed globally by the human (`npx.cmd skills add coingecko/skills -g -y`).
- The `claude` CLI is not installed on this machine (the desktop app is used), so instead of
  `claude mcp add` the two MCP servers are declared in a project-scoped `.mcp.json` (no secrets),
  which is what `claude mcp add --scope project` writes. They load on the next session start.

## 2026-12-10: Phase 1, CoinGecko client and Day 0

- MCP servers (`coingecko`, `coingecko-docs`) confirmed loaded in session 2; install box ticked.
- Trade-history path: CoinGecko `wallets/{address}/trades` works on the hackathon Analyst key.
  No Helius/RPC fallback needed.
- Wallet PnL (`/onchain/wallets/{address}/pnl?networks=solana`) also works on the Analyst key
  (SPEC's "Enterprise only" was wrong). Still used only as a cross-check.
- Client: plain `fetch` + `zod` (no SDK). Token bucket 400/min with burst capacity 40, so any
  60 s window allows at most 440 calls (plan limit 500). Retries 429, 5xx and network errors,
  4 tries total, backoff 500 ms x 2^n plus up to 100% jitter, honouring `Retry-After`. Other 4xx
  fail at once. Disk cache in dev only (`server/.cache/http`, keyed by full URL; the key is a
  header so never in the URL). Policies: closed candles and closed trade windows permanent; live
  pool/token/PnL data 10 min; holders chart 1 h; live token prices never cached.
- Logger writes JSON lines to stderr (stdout is reserved for the MCP stdio transport). No pino.
- Schemas use `z.looseObject`: required fields typed strictly (fail loudly), extra fields allowed.
  Decimal values stay strings as returned and are parsed at use.

Differences from CLAUDE.md found at Day 0:

1. Wallet trades exclude anomalous trades unless `include_anomalous=true`. Oasis always sends it,
   so it can exclude them itself and count them (CLAUDE.md section 7). Extra fields not listed in
   CLAUDE.md: `block_number`, `tx_from_address`, `price_*_in_currency_token`.
2. Wallet trades reject a `to` in the future (400 "Invalid range"). Window ends are floored to the
   minute, never rounded up. A trade in the last <60 s before "now" is picked up by the next sync.
3. OHLCV `before_timestamp` returns the candle that *contains* the timestamp, and per the docs
   that candle "may include trades after this timestamp". Confirmed on the fixture: entry at
   05:56:18, newest candle opens 05:00. Phase 3 must drop any candle with
   `ts + interval > entry_ts` (the `assertBefore` guard will check candle close, not open).
   OHLCV also takes a `token` param (`base`/`quote`/address); the traded token may be the quote
   side of a pool, so the wrapper exposes it.
4. `holders_chart` points are `[ISO timestamp, count]`, not unix timestamps, at daily resolution
   for `days=30` but weekly for `days=max` (2 points for the demo token). Phase 3 will use `30` for
   entries within 30 days and `max` otherwise, and store the point's own date as `as_of`.
5. `token_info.mint_authority` / `freeze_authority` are `"yes"`/`"no"` strings, not addresses.
6. Onchain `token_price` accepts up to 100 addresses per call on Analyst.
7. `pool` has `reserve_in_usd` only (no per-token reserves); that is the liquidity figure.

## 2026-12-10: Demo wallet (public wallet)

- Demo wallet: `CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ`. A public Solana wallet, not
  affiliated with Oasis, labelled as a public wallet wherever it appears.
- How chosen: took 10 active long-tail tokens from `/onchain/networks/solana/trending_pools`,
  pulled `top_traders` for each (sorted by realized PnL and by buy volume), kept unlabelled traders
  with 2 to 25 trades in that token (drops bots and CEX/LP wallets), then counted each candidate's
  swaps over 90 days. Of 11 candidates, this one fits best: 114 swaps from 11 Sep to 8 Dec 2026
  (5 flagged anomalous), 40 non-quote tokens, 33 both bought and sold (so well over 10 closed
  positions), roughly half of those in profit by a quick in/out USD comparison (not Oasis's PnL).
  CoinGecko reports realized PnL $7,378.72 over 57 tokens (all-time, not just 90 days).
- Backups for phase 12 tests: `EtXTBj39AkDWoR5oji6Wv7bVjqBeQwHPMEH9AKdJwqWx` (47 swaps, 7
  round-trip tokens, "few swaps") and `BgBmttsmMJ77LPMresWREKUeeVBbRYAQdz8aWjfifS88` (525 swaps,
  "very active"). Both public wallets.
- Day 0 fixtures: `server/fixtures/day0/` (14 raw responses + `manifest.json` with URL, time and
  status per call; no keys). Demo token for single-token fixtures: LIANG
  `h649hRTwuLGWh68BzEq8EZqburVdLoiX8ckRcV3pump`, pool `J7SLUMCEDcFBZiXsJs2LzxNMhsW7Na4ywKEVLqyVhqvi`
  (the wallet's most-traded token).

## 2026-12-10: Phase 2, database, sync, positions, PnL

- **Database: PGlite locally and in tests instead of SQLite (deviation from CLAUDE.md section 5).**
  Drizzle needs separate schema code per dialect and its SQLite and Postgres query types do not
  mix, so "SQLite and Postgres" would mean two schemas, two migration sets and a duplicated data
  layer. PGlite is real Postgres compiled to WASM: zero setup like SQLite, but one schema
  (`drizzle-orm/pg-core`) and one migration set (`server/drizzle/`) for every environment, and the
  tests run the same SQL as Supabase. `DATABASE_URL`: `postgres://...` uses node-postgres
  (Supabase); `memory:` is in-memory PGlite (tests); empty or a path is PGlite on disk (default
  `server/.data/pglite`, gitignored).
- Versions: drizzle-orm 0.45.4, drizzle-kit 0.31.11, @electric-sql/pglite 0.6.3 (PostgreSQL 19),
  pg 8.23.1.
- **Trades unique key (deviation from TODO).** TODO asks for a unique key on
  `(tx_hash, from_token, to_token)`. The demo wallet's real data has 4 transactions with two or
  three separate swaps of the same pair (different log indexes, e.g. `..._40_...` and `..._20_...`
  in the CoinGecko trade id). That key would silently drop real trades. Fix: primary key is the
  CoinGecko trade id (tx hash + log index), and the unique index is
  `(tx_hash, from_token, to_token, id)`. Covered by `sync.db.test.ts`.
- Timestamps are unix seconds (`bigint`), raw CoinGecko decimals are stored as text, derived
  numbers as double precision.
- Extra columns and table not in TODO, needed by its tasks: `wallets.last_sync_stats` (anomalous
  count per sync), `positions.sold_qty` and `positions.proceeds_usd` (partial exits),
  `verdicts.cost_assumption_pct` (phase 9 asks to store it), and table `pnl_crosschecks` (TODO:
  "store the difference and the reason").
- Positions:
  - A leg's USD value is `amount x that token's price_in_usd` from the trade, else
    `volume_in_usd`, else null. Never estimated. On non-anomalous trades the per-leg value matches
    `volume_in_usd`.
  - A position opens at the first buy while the wallet holds none of the token, adds later buys,
    pairs sells FIFO across lots, and closes when the remainder is at most 0.5% of the quantity
    bought (dust, config `dustFraction`). Otherwise PARTIAL (some sold) or OPEN (none sold).
    Realized PnL = proceeds of matched qty - FIFO cost of matched qty. Position id
    `${wallet}:${token}:${first_entry_trade_id}`.
  - A sell with no earlier buy in the data (bought before the window, or received by transfer)
    has no cost basis: it is recorded as an unmatched sell and gets no PnL. The demo wallet has 18.
  - Token-to-token swaps follow TODO (sell of one, buy of the other). On the demo wallet these are
    long-tail tokens paired against tokenized stocks on launchpads (stonkfun, letsbonk, pump-fun),
    so some "positions" are in the tokenized stock used as the pair currency. Kept as TODO says.
  - Excluding anomalous trades can leave a position OPEN when its exit swap was the anomalous one
    (2 such on the demo wallet). Honest result of the exclusion rule.
  - Fees and priority fees are not in the trade data and are not modelled.
- Cross-check: compares Oasis realized PnL (closed + partial) with CoinGecko's per-token realized
  PnL over the tokens where Oasis has realized PnL. Over 5% stores a reason built from flags in
  the data (unmatched sells, still held, trade-count gap, full-history vs window, FIFO). Demo
  wallet result: Oasis $5,119.54 vs CoinGecko $5,269.54 over 29 tokens, -2.8%, under threshold.
  LIANG matches to the cent ($4,981.64).
- `pnpm sync <wallet> [days]` at the repo root runs `server/scripts/sync.ts`.

## 2026-12-10: Phase 3, point-in-time features and evidence

- Bands live in `packages/shared/src/bands.ts` as half-open ranges `[min, max)` with stable ids
  (`lt_6`, `6_24`, `24_168`, `gte_168`, ...). Percent features (`ret_1h_prior`, `ret_24h_prior`,
  `size_vs_hourly_vol`) are stored in percent units (45 = +45%), so agents and the grounding
  validator see the same number a human would write.
- **Closed-data rule.** A candle is usable only if it *closed* by the entry (`ts + interval <=
  entry_ts`), not just opened before it. The candle containing the entry is dropped. On the real
  fixture that candle traded $593k and spiked about 4x right after the entry; including it would
  have leaked the outcome. `assertBefore(knownAt, entry_ts)` is called with the close time.
- **Holder points.** The newest `holders_chart` point (labelled today 00:00) already equals the
  live holder count, so a point labelled day D at 00:00 carries day D's count. A point is used only
  once its period has ended (`ts + spacing <= entry_ts`; spacing 1 day for `days=30`, 7 days for
  `max`). `days=30` is used when the entry is within 29 days of now, `max` otherwise.
- Feature definitions (hourly candles, `before_timestamp = entry_ts`, limit 48):
  - `ret_1h_prior` / `ret_24h_prior`: close of the last closed candle divided by the close of the
    latest candle that closed 1 h / 24 h earlier, minus 1. Because the last closed candle can end
    up to 59 minutes before the entry, the move ends at that close, not at the entry.
  - `vol_24h_prior_usd`: sum of volumes of closed candles in the 24 h ending at that close.
  - `size_vs_hourly_vol`: size / volume of the full clock hour before the entry's hour. Null if that
    hour has no candle (no trades): the ratio would be infinite, and Oasis does not fill it.
  - `pool_age_hours`: `(entry_ts - pool_created_at) / 3600`. Null if creation is after the entry.
- **Current-only fields** (`liquidity_usd`, `gt_score`, `top10_pct`, `mint_authority`,
  `freeze_authority`) follow CLAUDE.md section 7: used only for entries under 6 hours old, stored
  with `point_in_time = false` and a note. This is a deliberate exception to non-negotiable 3,
  written in CLAUDE.md itself; set `CURRENT_ONLY_MAX_AGE_HOURS = 0` to disable it. It does not
  affect the demo wallet (newest entry is 2 Dec, all 28 are null with a reason).
- **Outcomes kept apart.** Outcome metrics (return at exit, max adverse and favourable move during
  the hold, SOL return over the same window) go to a separate `outcomes` table, never to
  `evidence` or `snapshots`, so agents cannot be handed them. Resolution: 5-minute candles for
  holds up to 72 h, hourly up to 990 h, daily beyond. MAE/MFE use candles overlapping the hold,
  relative to the wallet's average entry price.
- Evidence rows: one per feature value plus the raw inputs agents may quote (pool_created_at,
  last close, close 1 h / 24 h before, prior hour volume, position size, entry price). Agent-facing
  id is `e{row id}`. `retrieved_at` is the time of the call (a cached response may be older; for
  closed candles the data cannot change).
- **Finding on the demo wallet:** it mostly buys pools 0 to 0.3 h old (16 of 28 closed positions
  have no closed hourly candle before entry), so `ret_1h_prior` is missing for 16 and
  `ret_24h_prior` for 24. Pool age is present for all 28. TODO specifies hourly candles; a 5-minute
  fallback for very young pools would fill some of these but is not in TODO, so not built.
- `pnpm features <wallet>` builds snapshots and outcomes for a synced wallet. Demo wallet: 28 of 28
  closed positions have an entry snapshot, 216 evidence rows, 0 dated after their entry, 132
  CoinGecko calls on a cold cache, 0 on a warm one.

## 2026-12-10: Phase 4, agents and grounding validator

- Provider: `LlmProvider.complete(messages, schema, opts)`; Groq implementation over its
  OpenAI-compatible REST API with plain `fetch` (no SDK), `response_format: json_object`,
  temperature capped at 0.2, 60 s timeout, one retry (after `retry-after` on 429, max 60 s).
  Output parsed with zod. Model names only from `LLM_MODEL_DEBATE` / `LLM_MODEL_JUDGE`.
- Models available to the Groq key on 10 Dec: `openai/gpt-oss-120b`, `openai/gpt-oss-20b`,
  `qwen/qwen3.8-27b` (plus non-chat models). Choice left to the human (env).
- **Similar positions (stricter than TODO).** TODO: same wallet, at least 3 of 5 shared bands,
  entry earlier than the target. Oasis also requires the similar position to have EXITED before
  the target's entry, because its realized PnL is shown to the Bear; a result known only after the
  target entry would be look-ahead (non-negotiable 3). A missing band never counts as shared.
  Ordered by bands shared, then most recent exit; max 5.
- Similar-position facts the Bear quotes ("done this N times, lost on M") are stored as evidence
  rows (`endpoint = oasis:similar_positions`): count, losses (realized PnL at or below 0), wins,
  total PnL, loss rate, and each similar position's realized PnL. They are refreshed on each grade.
- Band definitions are given to agents as citable evidence items `def_<feature>` (not stored in
  the DB), so a band edge like "under 6 h" is grounded instead of being an unchecked number.
- Prompts: `server/src/agents/prompts/{bull,bear,judge}.v1.md` plus shared rules
  `_rules.v1.md`. Stored tag per grade: `bull.v1+bear.v1+judge.v1+rules.v1`. Prompts tell agents
  not to write dates, times or durations as digits, to name missing data as missing, and never to
  use "financial advice", "prediction", "guarantee" or "edge". The build copies prompts to `dist`.
  All prompts are new; nothing reused from the RYO/Strata build.
- **Grounding validator** (`agents/validate.ts`):
  - Extracts numbers from text (`$`, commas, `k/m/b/thousand/million/billion`, `%`, signs). Before
    extraction it removes evidence ids (`e12`, `def_*`), snake_case field names (`ret_1h_prior`)
    and base58 addresses, which contain digits but are not quantities. Numbers attached to words
    (`4x`, `24h`) are still extracted and must be grounded.
  - A number matches a cited evidence value if within 1%, or equal to the value rounded to 2
    significant figures. Magnitudes are compared so "down 52%" can render -52. No unit scaling (a
    fraction is never matched to a percent).
  - Citing a feature value (e.g. pool_age_hours) also allows the edges of that feature's fixed
    bands (6, 24, 168), so "under 6 hours" is grounded. Edges are definitions, not data; any other
    number still has to match. Added after the first run dropped many such claims.
  - Dates/times in text must appear in a cited item's string value or `as_of`.
  - Claims are checked against their own `evidence_ids`; `stance` and `invalidation` against all
    provided evidence; the Judge's `reason` against its `deciding_evidence_ids`, which must exist.
  - One retry with the errors appended; then failing claims are dropped, failing text fields are
    blanked, unknown deciding ids removed, and the grade is marked `partially_grounded`.
- Debate core (`agents/debate.ts`) is shared by autopsy grading and, in phase 8, `check_trade`.
  Bull then Bear run one after the other (they share one model's per-minute token budget), then
  the Judge sees their grounded outputs.
- Vitest `hookTimeout` raised to 60 s: several PGlite instances starting in parallel exceeded 10 s.

- 2026-12-10: Groq free tier allows 8000 tokens per minute per model, and the first grading run hit
  429s with no Retry-After header. The provider now (a) waits on 429 using Retry-After, else the
  "try again in Xs" text in the body, else 10 s, capped at 90 s, up to 30 waits per call (8 ran out on ~4.6k-token prompts), and these
  waits do not use up the single output retry; (b) on invalid JSON or a schema failure, retries once
  with the bad reply and the errors fed back; (c) caps output at 1800 tokens (Groq counts prompt + cap against the 8000 limit, so a 3000 cap made
  retries impossible to fit) and sends compact JSON; a request that can never fit fails at once.
  (d) on a dropped connection or timeout, backs off 5, 10, 20, 40, 60 s and resends without using
  the retry (the dev machine's connection drops intermittently).
  Grading is therefore slow (minutes per position) but every grade is complete and validated.
- 2026-12-11: Groq free tier also caps each model at 200,000 tokens per day. A full grade (Bull,
  Bear, Judge, retries) uses roughly 25-30k tokens, so about 7 positions fit per day. The human
  chose to stay on the free tier, so demo-wallet grading runs in daily batches and finishes around
  14 Dec. The phase 4 "Run grading" box stays unticked until every closed position is graded; later
  phases proceed meanwhile because none of them needs every grade. A daily-limit 429 now fails at
  once with a clear message instead of waiting.
- 2026-12-11: Incident. Stopping a background grading run stopped only its shell, not the node
  process. Three grading runs then wrote the same on-disk PGlite store at once, which corrupted it
  (duplicate evidence ids, unreadable grade rows) and spent the daily Groq budget three times over.
  Fix: the damaged store is kept as `server/.data/pglite-corrupt-20261211` (untracked), the wallet
  was re-synced and re-snapshotted into a fresh store from the CoinGecko disk cache (same 28 closed
  positions, same $71.82 realized PnL), and all grades are redone, because a grade whose cited
  evidence ids may point at the wrong rows cannot be trusted (non-negotiable 4). `openDb` now takes
  a lock file per PGlite store and refuses a second process; grading checkpoints after each grade.

## Phase 5: patterns, rules, backtests, scoreboard (2026-12-10)

- Rule DSL lives in `packages/shared/src/rules.ts` so the server, MCP tools and web page evaluate
  rules identically. `between` is half-open [lo, hi), matching the bands, so a rule built from a
  band fires on exactly that band. A rule on a missing feature returns `NO_DATA` and never fires.
- Rule ids from bands: `pool_age_hours_lt_6`, `pool_age_hours_between_6_24`,
  `pool_age_hours_gte_168`; negative numbers use `m` (`ret_1h_prior_lt_m10`) to keep ids
  `[a-z0-9_.-]` for on-chain storage.
- Proposal thresholds are config (`PATTERN_MIN_N` default 5, `PATTERN_MAX_WIN_RATE` default 0.3).
  The config schema and `proposeRules` both refuse n below 5.
- Proposed rules default to `BLOCK` (the TODO example). The trader can soften one to `CAUTION`
  before signing. Simpler than inventing a second threshold for choosing the action.
- A win is realized PnL above 0; zero or below is a loss (TODO wording). Positions with no
  realized PnL are excluded from every count, and every output shows n.
- Backtests treat both BLOCK and CAUTION as skipping the trade: the backtest answers "what if I had
  listened". Positions where a rule could not be evaluated are counted as `no_data` and kept.
- Hold SOL uses `sol_return_pct` already stored with each outcome (phase 3), so the scoreboard
  needs no new API calls. Positions without a SOL price are counted as `missing`.
- Follow the Judge counts skipped positions as PnL 0 and reports graded and ungraded counts.
- Pattern, backtest and scoreboard tests use small hand-built position lists, not CoinGecko data:
  they test pure arithmetic, and every expected value is computed by hand in the test comments.
  No API fixture was invented.
- Limits of grading history with the Judge. The Judge's verdict on a past trade is only meaningful
  because agents see pre-entry data alone (point-in-time features, similar positions that had
  already closed). Even so:
  - Samples are small (tens of positions per wallet), so a band's win rate can swing on one trade.
    Every pattern, rule and score shows n for this reason.
  - The models may know famous tokens' later history from training data. Prompts never name
    outcomes, but a model could recognise a well-known token address. Most demo-wallet tokens are
    obscure fresh launches, which limits this.
  - Follow the Judge is in-sample: rules and grades come from the same history they are scored on.
    It describes the past, not a prediction or a proven edge.
  - Settlement and outcome prices are CoinGecko reads; costs and slippage are not modelled.
- First `pnpm analyze` on the demo wallet (2026-12-11): 28 closed positions, 3 proposed rules
  (size under 1% of prior-hour volume, won 2 of 10; holder count 2,000 to 10,000, won 1 of 5;
  1-hour prior move -10% to 10%, won 2 of 8). Actual $71.82, Hold SOL -$7.21 (n=28 each). Follow
  the Judge waits for the daily grading batches.

## Phase 6: MCP server, part 1 (2026-12-11)

- MCP SDK `@modelcontextprotocol/sdk` 1.32.2, `registerTool` with zod input schemas. stdio and
  Streamable HTTP (`/mcp`, one transport per session, `/health` for hosting) in `src/mcp/main.ts`.
- Tool logic lives in `src/mcp/tools.ts`, independent of the transport, so tests call the real
  server through the SDK's in-memory client.
- `analyze_wallet` grades only positions without a stored grade and snapshots only positions
  without a snapshot (re-snapshotting would renumber evidence that stored grades cite). Grading
  stops after `GRADE_BUDGET_SECONDS` (default 240) or at the first daily-limit error and says how
  many positions remain; free LLM tiers are far slower than an MCP client will wait.
- `max_positions` takes the most recent N closed positions; patterns, rules and the scoreboard are
  computed over that same set.
- "Weakest patterns" in the summary need n >= 3; thinner bands are in the JSON but not headlined.
- `get_rulebook` reads the database until the phase 7 program exists; it already returns the
  `rules_hash` that will be stored on-chain.
- Signing links need `PUBLIC_BASE_URL`; without it the tools say the page is not configured
  rather than invent a URL.
- The empty-wallet test uses a real CoinGecko response captured for the devnet agent address,
  which has never swapped on Solana mainnet (`server/fixtures/empty_wallet/`).
- The `claude` CLI is not installed here, so the manual check used the official MCP TypeScript SDK
  client over stdio (`pnpm mcp:smoke <wallet>`), the same transport Claude Desktop uses. Output is
  in `docs/examples/analyze_wallet.json`. Grades were 0 at that moment (daily LLM limit), and the
  output says so.

## Phase 7: Anchor program (2026-12-11)

- Toolchain (WSL Ubuntu, GLIBC 2.43): Rust 1.100.1, Solana CLI 4.1.2 (Agave), Anchor CLI 1.2.1
  via AVM, `anchor-lang` =1.2.1 with `init-if-needed` (default `solana-v3` crates). 4.1.2 is the
  Solana CLI that Anchor 1.2 is tested against. Pinned in `Anchor.toml` `[toolchain]`.
- TypeScript client: `@anchor-lang/core` 1.2.1 (Anchor 1.0 renamed `@coral-xyz/anchor`) with
  `@solana/web3.js` 1.99.0, the line `@anchor-lang/core` depends on. CLAUDE.md names the old
  package; this is the same library under its current name.
- Program ID `57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi` (devnet). Its keypair lives in
  `.keys/oasis-program.keypair.json` (gitignored) and is copied to `target/deploy/` before a build,
  so the ID survives a clean `target/`. Deployed 2026-12-11 for about 0.49 SOL.
- `init_config` ran with admin = agent = the devnet agent key
  `4zrAZWPvVHvTmCZy2as7PPqma6GBpfDX65fb4186F58x`. Config PDA
  `9f2DaAtbd4hWAwBesE6tm3wgNn3U5A1Azw4VGgTbnpL2`.
- Smoke test: one verdict committed at seq 0 for the agent's own address (a devnet test user, not a
  trader), labelled as a test in its evidence hash input, and read back. `pnpm chain:init --smoke`.
- Field encodings: side 0 BUY / 1 SELL; decision 0 PROCEED / 1 CAUTION / 2 BLOCK; result
  1 RIGHT / 2 WRONG / 3 NEUTRAL (Oasis's own label; 0 = unsettled); confidence in basis points
  (max 10000); prices as integer USD x 1e9, 0 when unknown. Anything else is `BadEnum`.
- `upsert_rulebook` uses `init_if_needed` on a PDA seeded by the signer, so nobody can write
  another user's rulebook (the authority check is a second guard). The counter is created on the
  first commit, as the TODO says.
- Program tests run on LiteSVM through `cargo test` (the `anchor test` script), not a local
  validator: fast, and the clock can be moved for the settle-window tests. LiteSVM 0.12 could not
  load a program built by Solana 4.1.2 (newer SBPF version); 0.15.2 runs the Agave 4.1 runtime but
  does not compile against the 4.2 runtime crates cargo picked, so the Agave runtime crates are held
  at `~4.1` in dev-dependencies. `Cargo.lock` is committed.
- Run the tests with `anchor test --skip-build --skip-deploy` (Anchor.toml points at devnet, so a
  bare `anchor test` would deploy). Building on WSL's own disk (`CARGO_TARGET_DIR`) is about 5x
  faster than on `/mnt/c`.
- `rules_hash` = `rulebookHash()` in `@oasis/shared`: SHA-256 of canonical JSON of the accepted rules
  sorted by id, each with its full definition. `get_rulebook` reads the on-chain rulebook, returns
  its PDA and version, and reports `hash_match`; a mismatch is stated in the text.

## Phase 8: check_trade (2026-12-11)

- Rules are trusted only when the DB's accepted rules hash to the rulebook signed on-chain
  (`rules.status`: verified / no_signed_rulebook / mismatch / chain_unavailable). Anything but
  `verified` applies no rules and says so. The chain stores only the hash; rule bodies come from
  the DB and are checked against it.
- Live features reuse `computeEntryFeatures` with the entry time set to the check time, so the
  same point-in-time guard applies. The token's pool is the first result of CoinGecko's "top pools
  by token" endpoint (`/onchain/networks/solana/tokens/{mint}/pools`), which TODO.md did not list.
  Current-only fields (liquidity, GT Score, top-10 share, authorities) are used, as CLAUDE.md
  section 7 allows for check_trade. Live reads are stamped with the check time.
- The trade size is the trader's input (source Oasis, not CoinGecko); the entry price is the live
  CoinGecko token price.
- Decision = the stricter of the rules result and the Judge's verdict. A fired BLOCK rule decides
  alone with confidence 1 and no model call. If the agents cannot run (no LLM configured, Groq
  daily limit), the decision is CAUTION with confidence 0 and the reason is stated; Oasis never
  says PROCEED without agents.
- The verdict record (inputs, pool, price, rule results, agent outputs, prompt version, models) and
  every evidence row are hashed together (canonical JSON, SHA-256). That hash goes on-chain.
- Only committed verdicts are stored in `verdicts` (seq exists only on-chain). A failed commit
  returns `committed: false` with the error; its evidence stays in the DB under the check id.
  Commits are serialized in-process; a `WrongSeq` gets one retry with a fresh seq.
- Test fixtures for check_trade are real CoinGecko responses for BONK captured at one moment by
  `scripts/capture-check.ts` (`server/fixtures/check/`).
- Live run (2026-12-11, `pnpm check:live`, MCP over stdio): 5 checks for the demo wallet, $100 BUY
  of BONK, WIF, JUP, POPCAT and RAY, horizons 1/1/4/24/24 h. All committed on devnet as verdicts
  #0 to #4 for that wallet, and each on-chain evidence hash matches the stored verdict. All five are
  CAUTION with confidence 0: the wallet has no signed rulebook, and Groq's free-tier daily limit was
  used up (one call also hit a Groq `json_validate_failed`). The outputs say this. Agent-backed
  checks resume when the daily budget resets.
- Fixes from that run: Groq error bodies carry the account's organization id, so provider error
  text is redacted (`redactIds`) and the four saved examples were redacted the same way (only the
  id changed). Groq's `json_validate_failed` 400 is now a bad output, retried with feedback. One
  WIF commit failed on a dropped RPC connection and was reported as not committed (example kept as
  `check_trade_69f791a2.json`). Commits now retry once after a network error, but first look
  on-chain for that seq with the same evidence hash, so a retry never writes a second verdict for
  one check. The rulebook read also retries once.

## Phase 9: settler and track record (2026-12-11)

- Result rule (`settlementResult`): net = token return minus the cost assumption for a BUY check,
  minus the token return minus the cost for a SELL check ("mirror"). PROCEED is RIGHT when net > 0;
  CAUTION and BLOCK are RIGHT when net <= 0. Cost assumption `SETTLE_COST_PCT`, default 1 percent,
  stored with each verdict and inside its hashed record from now on. Verdicts #0-#4 were committed
  before the column was filled; they settle with the config value at settle time, which is stored.
- NEUTRAL (on-chain result 3) when the verdict had no entry price, or when no price is available
  `SETTLE_PRICE_GRACE_HOURS` (default 24) after the horizon. Until then the settler waits.
- Settlement price is the CoinGecko simple token price read when the settler runs, not the price
  exactly at the horizon. The settler runs every `SETTLER_INTERVAL_MINUTES` (default 15) in the
  hosted (`--http`) server, so the delay is at most one interval plus RPC time; `settled_at`
  records it. `pnpm settle` runs it once. App-attested, not an oracle.
- If a verdict is already settled on-chain (earlier run not stored, or a dropped connection), the
  settler stores the latest transaction on that verdict instead of failing.
- Track record "decided by": `rules` when a BLOCK rule fired, `judge` when the Judge ran, `default`
  when agents could not run (CAUTION fallback). Hit rate excludes NEUTRAL from n.
- Hold-SOL comparison: for each settled verdict, the same USD size in SOL from commit to settlement
  (CoinGecko `/coins/solana/market_chart/range`, nearest point within 1 hour), against following
  the verdict (the trade's net return if PROCEED, nothing if CAUTION or BLOCK).
- Sequence gaps: numbers below the on-chain counter with no stored verdict.
- Rule review: each accepted rule's backtest is re-run on the latest 50 closed positions in
  `get_rulebook`; a negative net effect flags it for removal (never removed automatically: the
  trader signs removals).
- Skipped (optional TODO item): updating pattern stats when a settled verdict maps to a later real
  trade. Checks are not linked to the wallet's later swaps yet; patterns refresh on the next
  `analyze_wallet` anyway.
- Hosting (2026-12-11): Railway project `oasis` in the user's account (lee.xamb@gmail.com), service
  `oasis-server` built from the root `Dockerfile` (Node 22, `pnpm deploy` of the server), public URL
  https://oasis-server-production-9e6978f5.up.railway.app (`/mcp` Streamable HTTP, `/health`).
  The hosted server runs the settler every 15 minutes.
- Production database is Railway Postgres, not Supabase as CLAUDE.md section 5 says: same Postgres
  and Drizzle code path, and it sits in the same project as the server. Simpler and still honest;
  switching is a `DATABASE_URL` change.
- The devnet agent key reaches Railway as the `AGENT_KEYPAIR_JSON` variable (no key file there).
  Devnet only; it never enters the image or git (`.dockerignore` and `.gitignore` exclude keys).
- Node 22 cannot bind named exports of `@anchor-lang/core` (CommonJS) from ESM; the chain client
  takes them from the default export. Found on the first hosted boot (local dev runs Node 26).
- The hosted Postgres starts empty. Verdicts #0-#4 were committed from the local server and live
  in the local database, so the local `pnpm settle` settles those; new checks made through the
  hosted server are settled by the hosted settler.
- Phase 9 acceptance (2026-12-11 03:54 UTC): verdicts #0 (BONK, 1 h) and #4 (WIF, 1 h) settled on
  devnet by `pnpm settle`, both CAUTION -> RIGHT (returns +0.41% and +0.50%, under the 1% cost);
  on-chain result 1 for both; `get_track_record` shows them (docs/examples/get_track_record.json).
  Both were fallback CAUTIONs without agents, so this proves the mechanism, not the agents' skill.

## Phase 10: web app (2026-12-11)

- Next.js 16.5.1 (App Router), React 19.3.1, `@solana/wallet-adapter-react` 0.15.40 with
  `-react-ui` 0.9.40 and `@solana/web3.js` 1.99.0, as CLAUDE.md and TODO.md ask. The installed
  solana-dev skill prefers `@solana/kit` + `@solana/react`; CLAUDE.md wins. Phantom, Solflare and
  Backpack are picked up through the Wallet Standard, so `wallets={[]}`. `bs58` 6 and `buffer` 6
  satisfy the adapter's peer dependency and web3.js's Buffer use in the browser.
- The web app builds `upsert_rulebook` by hand (IDL discriminator, 32-byte hash, u16 LE count)
  instead of bundling Anchor. A shared test vector checks it byte for byte against Anchor's own
  coder (`server/test/chain.encoding.test.ts`, `web/test/rulebook.test.ts`), and the PDA too.
- The server computes the new rule set and its hash (`GET /api/rules?...&add=&remove=`); the
  trader signs that hash in their own wallet. `POST /api/rules/accepted` changes the DB only when
  the trader's on-chain rulebook now holds the hash of the changed set: the chain is the proof, the
  request body is not. Rules removed by the trader become REMOVED.
- CORS on `/api/*` only for `WEB_ORIGIN`. No CoinGecko call or key in the web app: all data comes
  from the server API.
- Design: one accent colour (teal `#0f7a6c`, the wallet button restyled to match), tables scroll
  inside their cards on mobile widths.
- Acceptance (a wallet signs a rule change on devnet, seen in `get_rulebook` and on the record
  page) needs a wallet the user controls that has proposed rules, signed in a browser wallet. The
  demo wallet is public and not the user's, so it cannot sign its own rulebook. Pending the user.

## Phase 11: deploy (2026-12-11)

- Postgres runs on Railway (same project as the server) instead of Supabase, as TODO.md says.
  One account, private networking, no extra secret to manage. The server only needs
  `DATABASE_URL`, so moving to Supabase later is a variable change.
- Web app: second Railway service `oasis-web` built from `Dockerfile.web` (Next.js standalone,
  `outputFileTracingRoot` at the monorepo root). Only `NEXT_PUBLIC_*` values are baked in at build
  time. The server's `WEB_ORIGIN` and `PUBLIC_BASE_URL` point at it, so signing links work.
- `/health` returns 200 only when the database, CoinGecko `/ping` and the Solana RPC all answer;
  otherwise 503 with a short reason stripped of URLs and key-like strings. Cached 30 seconds so
  probes do not spend CoinGecko calls.
- Hosted database loaded by calling `analyze_wallet` for the demo wallet through the hosted MCP
  URL: 113 swaps, 28 closed positions, 3 proposed rules, the same numbers as locally.
- Fresh clone (`git clone`, `pnpm install`, `.env` filled per README, `pnpm build`, `pnpm test`,
  server start): builds, 161 tests pass, `/health` ok, MCP lists all 5 tools.
- "Works from Claude and Cursor": checked with the official MCP SDK client over Streamable HTTP
  against the hosted URL. Adding it to the user's own Claude and Cursor configs is left to the
  user (config change on their machine); the README has the exact snippets.
- Hosted MCP in clients (2026-12-11): the user confirmed the hosted URL works from Claude via the
  project `.mcp.json`. `.cursor/mcp.json` holds the same URL; it was not run in Cursor itself.
  Cursor speaks the same Streamable HTTP transport the MCP SDK client check used.

## Phase 12: hardening (2026-12-11)

- Full-history secret scan: 20 commits, no real secret. It flagged only the made-up
  `CG-abcdefghijklmnopqrstuvwxyz` placeholder in commit a953225's health test (since replaced).
  Nothing was pushed, but rewriting history for a fake value is not worth the risk, so the
  scanner allows that exact string only; any other `CG-` value still fails it.
- Required tests (CLAUDE.md section 11): all eight exist and pass. The program tests run with
  `cargo test` on LiteSVM (logged in phase 7), not `anchor test`; the program is unchanged since.
- Test wallets, all real and public, run through the local server on 2026-12-11:
  zero swaps `4zrAZWPvVHvTmCZy2as7PPqma6GBpfDX65fb4186F58x` (clean empty result), few swaps
  `3DUSnK9L2NShScJZRkzRL2aqDzhsmLiwmMFHXZsCYxjG` (7 swaps, 1 closed position, no rules), very
  active `2XHhYYpjcHaAPnMrbsKpf9jFwyJexcrJU3S6YUkXYnQt` (306 swaps, 42 closed positions), and a
  bot `C39ohmu1fxbQubgW9JVgDBHrKzgvr7RNrySdntdzfTyW` (about 3,000 swaps an hour). Addresses came
  from recent trades in BONK's top pool.
- The bot wallet failed first: unbounded paging, then a CoinGecko 408. Fixes: the trade sync stops
  after 20 pages (6,000 swaps), newest window first, and reports the span it covers
  (`swaps_complete_from`, and the text says older swaps were not fetched) instead of claiming 90
  days. 408 is now retried like a 5xx.
- Rate limiting: neither full analysis logged a CoinGecko retry or 429.
- Rule proposals now also need the band to have lost money in total. A band with a low win rate
  and a positive total (one big winner) produced a rule whose own backtest was negative
  (seen on the active wallet: won 1 of 5, net -$2.38). The demo wallet's 3 rules are unchanged.
- Attribution: error replies from MCP tools lacked the attribution and disclaimer; they now carry
  both, and a test calls every tool. Every web page has them in the shared footer.
- Wording: no "guaranteed", "predict", "edge" or "advice" in UI or tool text except inside the
  disclaimers. The grounding validator now also rejects agent claims using those words (retry,
  then the claim is dropped), so model output follows the same rule.

## Phase 13: starter rules and grading (2026-12-11)

- Starter rules (approved by the user on 2026-12-11, not in TODO.md): three standard bands any
  trader can adopt before their own history proposes rules, so a new wallet can sign a rulebook
  and see `check_trade` block. `BLOCK pool_age_hours_lt_6`, `BLOCK ret_1h_prior_gte_50`,
  `CAUTION holder_count_lt_500`, built with `ruleFromBand` from the fixed bands (nothing new), each
  labelled "starter rule, not mined from your trades", with its backtest on the wallet shown as
  usual (often n = 0). They are offered only while the wallet has no row for that rule id. On
  acceptance (chain hash must match, as for any rule) they get a normal ACCEPTED row, so
  `check_trade` applies them like any rule. `get_rulebook` lists them; `propose_rule_change`
  accepts their ids; `/sign?wallet=` with no change lists proposed and starter rules to pick from.
- Phase 1 GATE box ticked: the endpoint report was given at the time (see Phase 1 above) and the
  user said to start Phase 2; the tick was missed.
- Grading batch on 2026-12-11 (free Groq tier): 10 of 28 demo positions graded (6 BAD_ENTRY,
  2 UNCLEAR, 2 GOOD_ENTRY), 5 of 10 partially grounded (claims dropped by the validator), then the
  daily token limit. Three example grades saved in `docs/examples/`. The rest continues in daily
  batches. These grades are in the local database; the hosted demo wallet has its own (1 so far).
- The MCP server description now names all five tools.
- Phase 10 acceptance met on 2026-12-11: the user's devnet account
  `2ATNJdEuoGH2PSsBjVJUUNAZmeMBfi3ZQG8cMvJtLq8M` signed the starter rule `BLOCK pool_age_hours_lt_6`
  from the hosted web page (rulebook `PiKWSJdgfhDsTq8qJha9LvjHZSgXcSh9v3fZRTjNM2F`, v1);
  `get_rulebook` shows it accepted and verified by hash. A hosted `check_trade` on a token whose
  top pool was minutes old returned BLOCK with no model call, committed as that wallet's verdict
  #0 (`docs/examples/check_trade_block.json`). Phantom's scam warning on the user's main wallet was
  the scanner not knowing a new program and domain; a simulation of the same transaction succeeded.
  The user signed from a fresh devnet-only account instead.

## Pre-submission audit (2026-12-12)

- The phase 4 "Run grading" box was ticked on 2026-12-11 when the three example grades were saved,
  although the 2026-12-11 entry above says it would stay unticked until every position is graded.
  The box is left ticked (grading runs and is validated) and the phase 4 acceptance line in
  TODO.md now says it is only partly met: the free Groq tier grades about 7 positions a day.
- The landing page's "Track record" links now open the devnet wallet `2ATN…Lq8M`, whose signed
  rule and settled verdicts the landing showcase shows. The public demo wallet has no pre-trade
  checks on the hosted server, so its page showed "No checks yet". Both are linked in the README.
- Tool text says "1 rule", not "1 rules".
- Hosted check on 2026-12-12 after the Groq quota reset: `check_trade` JUP BUY for `2ATN…` was
  decided by the Judge (PROCEED, 68%) and committed as verdict #5, the first Judge-decided
  hosted verdict.
- Grounding: a claim that uses a strong price-move word ("surged", "spiked", "crashed", "dumped"
  and similar) must cite a `ret_*` return of at least +10% (up words) or at most -10% (down
  words), the 10% edge of the fixed `ret_1h_prior` bands. Otherwise it fails like an ungrounded
  number (one retry, then dropped). Prompted by hosted verdict #5, where Bear wrote "surged
  sharply" next to a +0.30% hourly return. The prompts are unchanged, so the prompt version stays
  v1; the change is in code only.
- Daily-limit fallback models: `LLM_MODEL_FALLBACKS` (comma-separated, optional). When a model's
  daily token budget is spent, the same request goes to the next listed model, and the spent
  model is skipped for an hour. On Groq's free tier each model has its own daily budget, so this
  raises daily grading capacity. Hosted value: `qwen/qwen3.8-27b,openai/gpt-oss-120b,openai/gpt-oss-20b`
  (the chat models this key can use; checked with Groq's /models on 2026-12-12). Grades and
  verdicts now store the model that answered (comma-separated when a fallback stood in), not the
  configured one. `reasoning_effort` is sent only to gpt-oss models, since qwen does not take it.
- 2026-12-12: with the fallback models, the hosted demo wallet finished grading: 29 of 29 closed
  positions graded (23 reused, 6 new, 0 failures). Phase 4 acceptance is now met on the hosted
  server. Follow the Judge: 1 GOOD_ENTRY taken, $0.66 (n = 1).
- 2026-12-12: hosted `check_trade` on a pool 0.01 h old (SAM, `C7hK…6RPT`) for `2ATN…` returned
  BLOCK from the signed rule with no model call, verdict #6. Two screenshots added in
  `docs/screenshots/` (`analyze-wallet.png`, `check-trade-block.png`): the real text output of the
  hosted MCP server rendered as a transcript card, labelled as such in the README, since a chat
  client screenshot was not available from this environment.
- 2026-12-12 sweep: added `LICENSE` (MIT, as `package.json` already declared) and an explicit
  `.keys/` ignore. Every tracked file is part of the project (the example JSONs back TODO phases 4
  and 8; `capture-check.ts` produced the check fixtures). Local scratch files were removed.
- 2026-12-13: Logo and favicon from the artwork the user supplied (an OASIS wordmark whose I is
  a palm tree). It was traced to vector paths, and the ® mark in the artwork was left out, since
  no trademark registration for Oasis is known here and a false ® is not allowed. Full wordmark: landing nav,
  header of the signing and record pages, README, link-preview image. Palm alone, white on a
  graphite rounded square: favicon.ico (16, 32, 48), icon.svg, apple-icon.png, the MCP server's
  `icons` and the server's `/favicon.ico` and `/icon.svg`. Source files in `docs/brand/`.
  `metadataBase` comes from Railway's `RAILWAY_PUBLIC_DOMAIN` build argument so link previews
  use the live domain.
- 2026-12-13 final sweep: `docs/examples/analyze_wallet.json` and `get_track_record.json` refreshed
  from the hosted server (all 29 positions graded; 7 verdicts settled, 6 right and 1 wrong). The
  earlier phase 4 and phase 9 acceptance outputs referenced above stay in git history
  (commit 2865770 and before). The track record screenshot was retaken with all seven verdicts.
  The demo video project and its script live outside the repo (`video/`, ignored).
- 2026-12-13: demo video published (https://youtu.be/Q5zLHrRE4k8, 1:58) and linked in the README.
  `TODO.md` was taken out of the repository at the user's request and is kept locally (ignored);
  earlier references to it here describe the plan as it stood, and it remains in git history.
- 2026-12-13: `CLAUDE.md` and `docs/SPEC.md` were also taken out of the repository at the user's
  request and are kept locally (ignored). References to them here and in code comments describe
  the rules the build followed; both files remain in git history.
