# SPEC: Trade Autopsy MCP Server

Working name: `PROJECT_NAME` (pick a new name, do not reuse "Strata").
Hackathon: CoinGecko x Superteam "Long Tail" on Solana. Deadline 15 Dec 2026, 23:59 UTC.
Track: confirm in the builders' Telegram (likely Trading, since the FAQ sends trading tools there).

## 1. What it is

An MCP server that reads a Solana wallet's real swap history, rebuilds the market at each
trade from CoinGecko data, has Bull, Bear and Judge agents grade each trade, mines patterns,
proposes rules the user can accept on-chain, and checks new trades against those rules
before the user signs.

The main product is the MCP server. Anything that speaks MCP (Claude Desktop, Claude Code,
Cursor) can use it. A small web page exists only for signing rule changes and showing the
track record.

## 2. Non-negotiables

- Every number an agent outputs must come from the evidence set. Code checks this.
- Point-in-time only. When grading a trade at time T, no data after T goes into the debate.
  Post-trade data is used only for scoring the outcome.
- No fabricated results. If data is missing, the field is `null` and the output says so.
- Every pattern and rule shows its sample size.
- No trade execution, no custody, no private keys for users.
- API keys only in env vars. `.env.example` has placeholders only.
- CoinGecko attribution on every UI surface and in tool outputs that show its data.

## 3. Stack

- TypeScript, Node 20+
- `@modelcontextprotocol/sdk`, with stdio transport (local) and Streamable HTTP transport (hosted)
- CoinGecko Pro REST API (Analyst key from the hackathon)
- Postgres via Supabase (or SQLite for local dev)
- LLM provider behind one interface (Groq by default, configurable)
- Anchor program on Solana devnet
- Next.js page for wallet signing and the track record (minimal)

## 4. Day 0 gate (do this before anything else)

Run each call with the hackathon key and save the raw JSON to `fixtures/`:

1. `GET /onchain/networks/solana/wallets/{address}/trades` (wallet swap history)
2. `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=...`
3. `GET /onchain/networks/solana/pools/{pool}` (check `pool_created_at`, reserves)
4. `GET /onchain/networks/solana/tokens/{token}/info`
5. `GET /onchain/networks/solana/tokens/{token}/holders_chart`
6. `GET /onchain/simple/networks/solana/token_price/{addresses}`

If (1) is not on the Analyst plan, switch trade ingestion to Helius or Solana RPC
(parse swaps) and keep CoinGecko for all market context. Record which path was used in the README.
Note that wallet PnL (`/onchain/wallets/{address}/pnl`) is Enterprise only. Do not use it.
Compute PnL from trades and OHLCV.

## 5. Data model

```
wallets(address PK, first_seen, last_synced_at)

trades(id PK, wallet, signature UNIQUE, ts, side BUY|SELL, token_mint, pool_address,
       amount_token, amount_usd, price_usd, source)

positions(id PK, wallet, token_mint, entry_trade_id, exit_trade_id NULL,
          entry_ts, exit_ts, entry_price, exit_price, size_usd,
          realized_pnl_usd NULL, hold_minutes NULL)

snapshots(id PK, position_id, kind ENTRY|EXIT, ts, features JSONB, evidence JSONB)
  -- features: see section 6. evidence: list of {id, source, endpoint, asset, value, retrieved_at, as_of}

grades(id PK, position_id, bull JSONB, bear JSONB, judge JSONB, model, prompt_version, created_at)

patterns(id PK, wallet, feature_key, band, n, wins, losses, avg_pnl_usd, total_pnl_usd, updated_at)

rules(id PK, wallet, rule_json, status PROPOSED|ACCEPTED|REMOVED,
      backtest JSONB, onchain_version NULL, created_at)

verdicts(id PK, wallet, seq, token_mint, side, size_usd, decision, confidence,
         rulebook_version, evidence_hash, entry_price, horizon_hours,
         committed_tx, settled_tx NULL, outcome_price NULL, result NULL, created_at)
```

## 6. Point-in-time features (per position, at entry)

All computed from data with timestamp <= entry_ts.

| key | source | note |
|---|---|---|
| `pool_age_hours` | pool `pool_created_at` | exact |
| `ret_1h_prior`, `ret_24h_prior` | hourly OHLCV before entry | exact |
| `vol_24h_prior_usd` | hourly OHLCV before entry | exact |
| `size_vs_hourly_vol` | trade size / prior hour volume | proxy for slippage risk |
| `holder_count` | holders_chart at or before entry | null if missing |
| `liquidity_usd` | current pool reserves | NOT point-in-time. Only use if entry is within 6h of now, else null |

Outcome metrics (post-trade, scoring only): realized PnL, hold time, max adverse excursion,
max favourable excursion, SOL-hold return over the same window.

Bands for pattern mining are fixed in `config/bands.ts` (e.g. pool age: <6h, 6-24h, 1-7d, >7d).

## 7. Agents

Inputs to each agent: the feature table, the evidence list with ids, and up to 5 similar past
positions from the same wallet (same bands on pool age, prior move, size ratio).

- Bull: case that the entry was sound. Must cite evidence ids.
- Bear: case against. Must cite evidence ids and the wallet's own similar past positions.
- Judge: `GOOD_ENTRY | BAD_ENTRY | UNCLEAR` for autopsy, `PROCEED | CAUTION | BLOCK` for
  check_trade. Returns confidence 0-1, the deciding evidence ids, and which rules (if any) fired.

Output schema (all agents):
```json
{ "stance": "...", "claims": [{ "text": "...", "evidence_ids": ["e3","e7"] }],
  "invalidation": "...", "confidence": 0.0 }
```

Grounding validator (`src/agents/validate.ts`):
- Extract every number from `claims[].text`.
- Each number must match a value in a cited evidence item (allow rounding to 2 sig figs or 1%).
- On failure, retry once with the errors appended. On a second failure, drop the claim and
  mark the grade `partially_grounded: true`.

## 8. Rules

Rule format:
```json
{ "id": "r_pool_age_lt_6h", "feature": "pool_age_hours", "op": "<", "value": 6,
  "action": "BLOCK", "reason_template": "Pool is {value}h old" }
```

Proposal: a pattern becomes a candidate rule when n >= 5 and win rate <= 30% (config).

Backtest per rule, over the wallet's own closed positions:
- trades skipped, losses avoided (USD), gains missed (USD), net effect (USD), n.

Rules are applied in code before any LLM call in `check_trade`.

## 9. MCP tools

All tools return JSON plus a short human summary. All include `"attribution": "Data by CoinGecko"`.

### `analyze_wallet`
Input: `{ wallet: string, lookback_days?: number (default 90), max_positions?: number (default 50) }`
Does: sync trades, build positions, snapshot features, grade each position, mine patterns,
propose rules with backtests.
Returns: summary stats, counterfactual scoreboard (actual vs follow-the-Judge vs hold SOL),
top patterns with n, proposed rules with backtests, a link to sign accepted rules.
Long-running: report progress via MCP progress notifications.

### `get_rulebook`
Input: `{ wallet: string }`
Returns: accepted rules (read from the on-chain Rulebook PDA, joined with backtests from DB),
proposed rules, on-chain version and account address.

### `propose_rule_change`
Input: `{ wallet: string, add?: string[], remove?: string[] }` (rule ids)
Returns: a URL to the signing page (Solana Action / wallet connect) with the change prefilled.
The server never signs for the user.

### `check_trade`
Input: `{ wallet: string, token_mint: string, side: "BUY"|"SELL", size_usd: number, horizon_hours?: number (default 24) }`
Does: live features from CoinGecko, apply rules in code, retrieve similar past positions,
run the debate, commit the verdict on-chain before returning.
Returns: decision, confidence, fired rules, Bull/Bear/Judge summaries with evidence,
similar past positions, `committed_tx`, `verdict_seq`.

### `get_track_record`
Input: `{ wallet?: string }`
Returns: settled verdicts, hit rate, Judge vs rules-only vs hold-SOL comparison, any gaps in seq.

## 10. Background jobs

- `watcher`: every 5 min, for opted-in wallets, fetch new trades. On a new closed position,
  run the autopsy and send a Telegram note (optional, behind `TELEGRAM_BOT_TOKEN`).
- `settler`: every 15 min, settle verdicts past their horizon. Fetch the outcome price from
  CoinGecko, call `settle` on-chain, update DB and pattern stats.

## 11. Solana program (Anchor, devnet)

Accounts:
- `Rulebook` PDA, seeds `["rulebook", user]`. Fields: `authority: Pubkey` (user), `version: u32`,
  `rules_hash: [u8;32]`, `rule_count: u16`, `updated_at: i64`.
- `AgentConfig` PDA, seeds `["config"]`. Fields: `agent: Pubkey`, `admin: Pubkey`.
- `Verdict` PDA, seeds `["verdict", user, seq.to_le_bytes()]`. Fields: `user`, `seq: u64`,
  `token_mint`, `side: u8`, `decision: u8`, `confidence_bps: u16`, `rulebook_version: u32`,
  `evidence_hash: [u8;32]`, `entry_price_e9: u64`, `horizon_secs: u32`, `committed_at: i64`,
  `settled: bool`, `outcome_price_e9: u64`, `result: u8`.
- `Counter` PDA, seeds `["counter", user]`. Field: `next_seq: u64`.

Instructions:
- `init_config(agent)` (admin)
- `upsert_rulebook(rules_hash, rule_count)` (signer = user, bumps version)
- `commit_verdict(...)` (signer = agent, seq must equal `counter.next_seq`, then increments)
- `settle_verdict(seq, outcome_price_e9, result)` (signer = agent, only after `committed_at + horizon_secs`)

Errors: `WrongSeq`, `TooEarly`, `AlreadySettled`, `Unauthorized`, `BadEnum`.

Honesty note for README: the outcome price is the app's CoinGecko read, attested by the agent
key. It is not an oracle. Long-tail tokens have no oracle feeds.

## 12. Web page (minimal)

- `/sign?wallet=...&add=...&remove=...`: connect wallet, show the rule diff with backtests,
  sign `upsert_rulebook`.
- `/record/[wallet]`: scoreboard, settled verdicts with explorer links, CoinGecko attribution.

## 13. Build order

1. Day 0 gate (section 4), fixtures saved.
2. Trade ingestion, positions, PnL.
3. Point-in-time features and evidence store.
4. Agents with grounding validator. Run on fixtures first.
5. Pattern mining, rule proposal, backtests, scoreboard.
6. MCP server with `analyze_wallet` and `get_rulebook`.
7. Anchor program, deploy to devnet, `commit_verdict` wired into `check_trade`.
8. `settler` job running as early as possible so verdicts settle before the demo.
9. Signing page and record page.
10. Watcher and Telegram (optional).
11. README, screenshots, demo video.

## 14. Acceptance tests

- Grading a position never reads data with timestamp > entry_ts (unit test with a fixture
  that has a future candle; it must be excluded).
- An agent claim with a number not in evidence is rejected.
- `commit_verdict` with a skipped seq fails with `WrongSeq`.
- `settle_verdict` before the horizon fails with `TooEarly`.
- `check_trade` on a trade that breaks an accepted rule returns `BLOCK` without an LLM call.
- `analyze_wallet` on a wallet with zero swaps returns a clear empty result, no invented data.
- No secret appears in the repo (`git grep` for key prefixes in CI).

## 15. README must include

- Setup steps and `.env.example`
- "How CoinGecko API is used" (list endpoints and what each feeds)
- "How Solana is used" (wallet history in, Rulebook and Verdict PDAs out, program ID, explorer links)
- MCP config snippet for Claude Desktop and Cursor
- 2 to 4 screenshots or GIFs
- Statement that it was built from 1 Dec 2026, with any reuse from earlier work disclosed
- Limits: sample sizes, liquidity not point-in-time, app-attested settlement prices

## 16. .env.example

```
COINGECKO_API_KEY=
LLM_PROVIDER=groq
GROQ_API_KEY=
DATABASE_URL=
SOLANA_RPC_URL=https://api.devnet.solana.com
PROGRAM_ID=
AGENT_KEYPAIR_PATH=
TELEGRAM_BOT_TOKEN=
PUBLIC_BASE_URL=
```
