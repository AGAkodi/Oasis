# CLAUDE.md: Oasis

Instructions for the coding agent building Oasis. Read this file in full before every session.
Then open `TODO.md` and continue from the first unchecked task.

## 1. What Oasis is

Oasis is an MCP server for Solana traders. It reads a wallet's real swap history from CoinGecko,
rebuilds the market at each trade using only data from before that trade, and has Bull, Bear and
Judge agents grade each entry. It mines the trader's losing patterns, turns them into rules the
trader signs into an on-chain rulebook, and checks every new trade against those rules before the
trader makes it. Every check is committed on Solana devnet before its outcome is known, then
settled automatically.

The loop is: autopsy, rulebook, guard.

- Hackathon: Long Tail, by CoinGecko API and Superteam. Track: Trading & Financial Markets.
- Deadline: 15 Dec 2026, 23:59 UTC. Treat 15 Dec 12:00 UTC as the real deadline.
- Main product: the MCP server. The web app exists only for wallet signing and the track record.
- Closest rival: Hindsight (a wallet trade journal in the same track). Oasis wins on what Hindsight
  lacks: signed rules, the pre-trade guard, MCP and the on-chain record. Never spend time polishing
  the journal view at the expense of those.

## 2. Non-negotiables

Breaking any of these can disqualify the entry. Stop and ask before doing anything that would.

1. No secrets in git. Keys live in `.env`, which is gitignored. Commit `.env.example` with empty
   values only. The CoinGecko key is used server-side only, never in browser code.
2. No fabricated data. Never invent prices, trades, results, wallets or screenshots. Missing data
   is `null` and is shown as missing. Fixtures must be real API responses.
3. Point-in-time only. When grading a trade at time T, nothing with a timestamp after T may reach
   the agents. Post-trade data is used only to score the outcome.
4. Every number an agent outputs must match a value in the evidence it cites. Code enforces this.
5. Every pattern, rule and score shows its sample size.
6. Oasis never executes trades, never holds funds and never asks for a user's private key.
   The user signs their own rulebook changes in their own wallet.
7. CoinGecko attribution wherever CoinGecko data is shown, in the UI and in tool output.
   Follow https://brand.coingecko.com/resources/attribution-guide.
8. Scores, labels and verdicts are Oasis's own, not CoinGecko fields. Say so in the UI and in
   tool output.
9. Nothing is called financial advice, a prediction or a proven edge.
10. All code is written from 1 Dec 2026 in this new repo. If any prompt or idea is reused from the
    earlier RYO build ("Strata"), log it in `DECISIONS.md` so the README can disclose it.

## 3. How to work

- Work through `TODO.md` one phase at a time, in order. Do not start a phase until every task and
  every acceptance check in the previous one passes.
- Tick each box (`- [x]`) in `TODO.md` as you finish it, in the same commit as the work.
- Some tasks are marked GATE. At a gate, stop, report what you found and wait for the human.
- Record every non-obvious decision in `DECISIONS.md` (date, decision, reason). Examples: which
  trade-history path was used, library versions, thresholds you chose.
- If something in this file or `TODO.md` turns out to be wrong (an endpoint behaves differently,
  a field is missing), do not work around it silently. Write it in `DECISIONS.md`, pick the
  simplest honest fix, and mention it in your next report.
- Prefer small, working increments. After each phase the project must build and its tests pass.
- Do not add features that are not in `TODO.md`. Stretch tasks come only after phase 12.
- When a task is ambiguous, choose the option that is simpler and more honest, and log it.

## 4. Tooling setup (once)

Install the CoinGecko tools so you know the API:

```
npx skills add coingecko/skills -g -y
claude mcp add --transport http coingecko https://mcp.pro-api.coingecko.com/mcp
claude mcp add --transport http coingecko-docs https://docs.coingecko.com/mcp
```

Use the Docs MCP to check endpoint parameters before writing a client method. Use the live data
MCP only for exploration. Oasis itself calls the REST API.

## 5. Stack

- Language: TypeScript everywhere except the Anchor program (Rust).
- Runtime: Node 20 or newer. Package manager: pnpm with workspaces.
- MCP: official `@modelcontextprotocol/sdk`. Support stdio (local) and Streamable HTTP (hosted).
- CoinGecko: plain REST with a thin typed client (`fetch` + `zod`). The official SDK
  `@coingecko/coingecko-typescript` may be used if it covers the onchain wallet endpoints.
- Database: Postgres (Supabase) in production, SQLite for local dev and tests. Use Drizzle ORM.
- LLM: one provider interface. Default provider Groq. Models come from env vars, never hardcoded.
  All model output is parsed and validated with `zod`.
- Solana: Anchor program on devnet. `@coral-xyz/anchor` and `@solana/web3.js` on the server.
- Web: Next.js (App Router) with Solana wallet adapter. Minimal styling.
- Tests: Vitest for TypeScript, `anchor test` for the program.
- Hosting: server and jobs on Railway. Web on Railway or Vercel.

Pin versions in `package.json` and `Anchor.toml`, and record them in `DECISIONS.md`.

## 6. Repo layout

```
oasis/
  CLAUDE.md
  TODO.md
  DECISIONS.md
  README.md
  .env.example
  pnpm-workspace.yaml
  packages/
    shared/            # types, zod schemas, rule DSL, bands config, hashing
  server/
    src/
      coingecko/       # REST client, rate limiter, cache, endpoint wrappers
      ingest/          # wallet trade sync, position pairing, PnL
      features/        # point-in-time features and evidence store
      agents/          # bull, bear, judge, prompts, grounding validator
      patterns/        # banding, pattern stats, rule proposal, backtests, scoreboard
      chain/           # Anchor client, commit and settle
      mcp/             # MCP server and tool handlers
      jobs/            # settler, watcher
      db/              # drizzle schema and migrations
    test/
    fixtures/          # real CoinGecko responses only
  programs/
    oasis/             # Anchor program
  web/                 # Next.js signing page and track record
  docs/
    screenshots/
```

## 7. CoinGecko API facts

- Base URL `https://pro-api.coingecko.com/api/v3`. Header `x-cg-pro-api-key`.
- Plan: hackathon Analyst key, 500 calls per minute, 500k calls, valid to 31 Dec 2026.
- Solana network ID: `solana`.
- Quote tokens. Wrapped SOL `So11111111111111111111111111111111111111112`,
  USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`,
  USDT `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB`. Native SOL in wallet balances is
  `11111111111111111111111111111111`.

Endpoints Oasis uses:

| Endpoint | Plan | Notes |
| --- | --- | --- |
| `/onchain/networks/solana/wallets/{address}/trades` | Analyst+ | `from` and `to` must be sent together, window max 30 days, default last 7 days. `per_page` up to 300. Cursor paging via `meta.next_cursor`. Fields: `block_timestamp`, `tx_hash`, `pool_address`, `pool_dex`, `kind`, `from_token_address`, `to_token_address`, `from_token_amount`, `to_token_amount`, `price_from_in_usd`, `price_to_in_usd`, `volume_in_usd`, `is_anomalous` |
| `/onchain/wallets/{address}/pnl?networks=solana` | Analyst+ (verify) | Per-token realized and unrealized PnL. Used only to cross-check Oasis's own PnL |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | All | `timeframe` day, hour, minute. `aggregate` (hour: 1, 4, 12; minute: 1, 5, 15). `before_timestamp` for point-in-time cuts. `limit` up to 1000. Each call covers at most 6 months |
| `/onchain/networks/solana/pools/{pool}` | All | `pool_created_at`, current reserves |
| `/onchain/networks/solana/tokens/{address}/info` | All | `gt_score`, `gt_score_details`, `mint_authority`, `freeze_authority`, `holders.count`, `holders.distribution_percentage` (Solana bands `top_10`, `11_20`, `21_40`, `rest`), `is_honeypot` (may be `"unknown"`) |
| `/onchain/networks/solana/tokens/{address}/holders_chart` | Analyst+ | `days` 7, 30 or max. Returns `[timestamp, holder_count]` pairs. Beta |
| `/onchain/networks/solana/tokens/{address}/top_holders` | Analyst+ | Live concentration only |
| `/onchain/simple/networks/solana/token_price/{addresses}` | All | Live price, used in `check_trade` and settlement |
| `/coins/solana/market_chart/range` | All | SOL price history for the hold-SOL baseline |

Rules for the client:

- Rate limit to 400 calls per minute with a token bucket. Retry 429 and 5xx with exponential
  backoff and jitter, max 4 tries.
- Cache every GET on disk in dev, keyed by full URL. Historical candles never change, so cache
  them permanently.
- Validate every response with `zod`. Fail loudly on shape changes.
- Treat `is_anomalous: true` trades as excluded by default and count them in the report.

What can be rebuilt for a past trade:

- Exact: pool age at entry, price moves and volume before entry, holder count (from
  `holders_chart`), outcome metrics.
- Current only: liquidity, GT Score, holder distribution, mint and freeze authority. Use them only
  in `check_trade` and for trades less than 6 hours old. For older trades, store `null`.

## 8. Solana facts

- Network: devnet only. RPC from `SOLANA_RPC_URL`.
- The agent keypair (from `AGENT_KEYPAIR_PATH`) commits and settles verdicts. It is a devnet key,
  never a mainnet key, and the file is gitignored.
- Users sign `upsert_rulebook` themselves from the web page. The server builds nothing that moves
  user funds.
- Settlement prices are app-attested CoinGecko reads, not an oracle. Say so in the README.

## 9. Agents and grounding

- Agents receive a feature table, an evidence list with ids, and up to 5 similar past positions.
  They never receive raw API responses or any data after the entry time.
- Output is JSON validated by `zod`:
  `{ stance, claims: [{ text, evidence_ids }], invalidation, confidence }`.
- The grounding validator extracts every number from `claims[].text` and checks it against the
  cited evidence values (allow rounding within 1 percent or 2 significant figures, and allow
  formatting like `$1.2k`, `12%`). One retry with the errors appended. Then drop failing claims
  and set `partially_grounded: true`.
- Rules run in code before any model call in `check_trade`.
- Temperature low (0.2 or less). Prompts live in versioned files, and the prompt version is stored
  with every grade.

## 10. Coding standards

- Strict TypeScript. No `any` unless unavoidable and commented.
- Pure functions for features, patterns, rules and backtests, so they are easy to test.
- Money in USD as numbers with 2 decimals at display only. Store raw values.
- All timestamps in UTC, stored as ISO strings or Unix seconds, never local time.
- Hash canonical JSON (sorted keys, no whitespace) with SHA-256 for evidence and verdict hashes.
- Log with a structured logger. Never log API keys or full env.
- Every MCP tool output includes `attribution: "Data by CoinGecko"` and
  `disclaimer: "Scores and verdicts are Oasis's own analysis, not CoinGecko data or financial advice."`

## 11. Testing

Required tests (they are listed again in TODO.md):

- A position grade never reads data after its entry time (fixture with a planted future candle).
- An agent claim with a number not in the evidence is rejected.
- Position pairing and PnL match hand-computed values on a fixture.
- Rule backtests match hand-computed values on a fixture.
- `commit_verdict` with a skipped sequence number fails. `settle_verdict` before the window fails.
- `check_trade` on a trade that breaks an accepted rule returns BLOCK without calling the model.
- `analyze_wallet` on a wallet with no swaps returns a clear empty result.
- A CI step fails if anything that looks like a key is committed.

Run all tests before every commit that closes a phase.

## 12. Git

- Small commits with clear messages, for example `phase-3: point-in-time features for entries`.
- Never commit `.env`, keypairs, `node_modules`, `target/` or cache folders.
- Push only when the human asks.

## 13. Reporting

At the end of each phase, report in a few lines: what now works, test results, anything that
behaved differently from these files, and the next phase. At a GATE, stop after the report.
