<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/oasis-logo-light.svg">
    <img src="docs/brand/oasis-logo.svg" alt="Oasis" height="120">
  </picture>
</p>

# Oasis

**An MCP server that finds a Solana trader's losing patterns, turns them into rules the trader
signs on-chain, and checks every new trade against those rules before it happens.**

Most traders repeat the same losing entries: chasing a pump, buying into thin pools, sizing too big
for the volume. Trade journals show what went wrong after the fact. Oasis closes the loop:

1. **Autopsy.** It reads a wallet's real swap history from CoinGecko, rebuilds the market at each
   entry using only data from before that entry, and has Bull, Bear and Judge agents grade it.
2. **Rulebook.** It mines the bands where the trader keeps losing (with sample sizes and backtests)
   and proposes rules. The trader signs the rules they accept into a rulebook account on Solana,
   from their own wallet.
3. **Guard.** Before a new trade, `check_trade` runs the signed rules first (no model is needed to
   block), then the agents, and commits the verdict on Solana devnet before the outcome is known.
   A settler grades each verdict when its horizon ends.

Built for the CoinGecko x Superteam **Long Tail** hackathon, Trading & Financial Markets track.

## Live

| | |
| --- | --- |
| MCP (Streamable HTTP) | `https://oasis-server-production-9e6978f5.up.railway.app/mcp` |
| Web app (signing, track record) | https://oasis-web-production-4cad5e8b.up.railway.app |
| Demo wallet (public, analysis and patterns) | https://oasis-web-production-4cad5e8b.up.railway.app/record/CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ |
| Signed rule and settled verdicts (devnet wallet) | https://oasis-web-production-4cad5e8b.up.railway.app/record/2ATNJdEuoGH2PSsBjVJUUNAZmeMBfi3ZQG8cMvJtLq8M |
| Example outputs | [`docs/examples/`](docs/examples): `analyze_wallet`, grades, a `check_trade` BLOCK by a signed rule, `get_track_record` |
| Health | https://oasis-server-production-9e6978f5.up.railway.app/health |
| Solana program (devnet) | [`57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi`](https://explorer.solana.com/address/57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi?cluster=devnet) |
| Demo video (1:58) | https://youtu.be/Q5zLHrRE4k8 |

## The five MCP tools

| Tool | What it does |
| --- | --- |
| `analyze_wallet` | Syncs the wallet's swaps (last 90 days), pairs them into positions with PnL, rebuilds point-in-time features for each entry, grades entries with Bull, Bear and Judge, mines weak patterns, proposes rules with backtests, and compares Actual vs Follow the Judge vs Hold SOL. |
| `get_rulebook` | Accepted and proposed rules with backtests, the on-chain rulebook (PDA, version) and whether its hash matches the stored rules. |
| `propose_rule_change` | Builds the new rule set and its hash and returns a signing link. Oasis never signs for the trader. |
| `check_trade` | Pre-trade check for a token, side, size and horizon: signed rules first, then live features and the agents. Returns PROCEED, CAUTION or BLOCK with evidence and similar past positions, and commits the verdict on devnet. |
| `get_track_record` | Committed and settled verdicts with explorer links, hit rate (with n), following the verdicts vs holding SOL, and any sequence gaps. |

Every tool output carries `attribution: "Data by CoinGecko"` and the disclaimer that scores and
verdicts are Oasis's own analysis, not CoinGecko data or financial advice.

## Screenshots

| `analyze_wallet` on the public demo wallet | `check_trade` blocked by a signed rule |
| --- | --- |
| ![analyze_wallet output](docs/screenshots/analyze-wallet.png) | ![check_trade BLOCK output](docs/screenshots/check-trade-block.png) |

| Signing a rulebook change | Track record with committed and settled verdicts |
| --- | --- |
| ![Signing page](docs/screenshots/signing-page.png) | ![Track record](docs/screenshots/track-record.png) |

The two tool screenshots are the real text output of the hosted MCP server on 12 Dec 2026, rendered
as a transcript card (inputs shown above each output), not a screenshot of a chat client.

The track record screenshot was taken on 13 Dec 2026 from the live site for a devnet wallet that
signed one starter rule (BLOCK when the pool is under 6 hours old). All seven verdicts (seq 0 to 6)
are committed and settled on devnet and can be checked on Explorer: 6 right, 1 wrong.
- Verdict 0: the signed rule blocks a buy in a pool minutes old; the token then fell 99%.
- Verdicts 1 to 4: fallback CAUTIONs, given while the Judge model's daily quota was used up.
- Verdict 5: a PROCEED by the Judge.
- Verdict 6: the rule blocks a buy in a pool about 36 seconds old that then rose 6.84%. It is labelled
  WRONG and stays on the record.

The scoreboard is empty because this wallet has no swap history. n = 7 is a small sample.

## Use it from an MCP client

**Claude Code**

```bash
claude mcp add --transport http oasis https://oasis-server-production-9e6978f5.up.railway.app/mcp
```

**Claude (claude.ai or desktop):** Settings → Connectors → Add custom connector, with the URL
`https://oasis-server-production-9e6978f5.up.railway.app/mcp`.

**Claude Desktop** (`claude_desktop_config.json`, through `mcp-remote`):

```json
{
  "mcpServers": {
    "oasis": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://oasis-server-production-9e6978f5.up.railway.app/mcp"]
    }
  }
}
```

**Cursor** (`.cursor/mcp.json`, already in this repo):

```json
{
  "mcpServers": {
    "oasis": { "url": "https://oasis-server-production-9e6978f5.up.railway.app/mcp" }
  }
}
```

Local stdio variants are in [`server/README.md`](server/README.md). Then ask, for example:
"Analyze wallet CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ with Oasis".

## How the CoinGecko API is used

All calls go from the server to the CoinGecko Pro REST API (`x-cg-pro-api-key` header, never in
the browser), through a typed client with a 400 calls per minute token bucket, retries with backoff
for 408, 429 and 5xx, `zod` validation of every response, and a disk cache in development.

| Endpoint | What it feeds |
| --- | --- |
| `/onchain/networks/solana/wallets/{address}/trades` | The wallet's swaps, in 30-day windows with cursor paging (at most 6,000 swaps per run; for bot-like wallets the newest span is used and the output says so). Anomalous trades are excluded and counted. |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | Price moves and volume before each entry, cut with `before_timestamp` so nothing after the entry is read; outcome prices after it. |
| `/onchain/networks/solana/pools/{pool}` | Pool age at entry (`pool_created_at`). |
| `/onchain/networks/solana/tokens/{address}/holders_chart` | Holder count at the entry time. |
| `/onchain/networks/solana/tokens/{address}/info` | GT Score, mint and freeze authority, holder distribution, honeypot flag. These are current values, used only in `check_trade` and for trades under 6 hours old. |
| `/onchain/networks/solana/tokens/{address}/pools` | The token's top pool for a live check. |
| `/onchain/simple/networks/solana/token_price/{addresses}` | Live price for `check_trade`, and the settlement price. |
| `/coins/solana/market_chart/range` | SOL price history for the Hold SOL baseline. |
| `/onchain/wallets/{address}/pnl` | Cross-check of Oasis's own PnL (in `pnpm sync`), not shown to users. |
| `/onchain/networks/solana/tokens/{address}/top_traders`, `.../top_holders` | Only in the `pnpm day0` exploration script, which picked the public demo wallet and captured test fixtures. |

## How Solana is used

- **In:** the trader's mainnet swap history (through CoinGecko) is the raw material.
- **Program** (Anchor 1.2.1, devnet), four account types:
  - `AgentConfig` (PDA `["config"]`): the admin and the agent key allowed to commit and settle.
  - `Rulebook` (PDA `["rulebook", trader]`): the SHA-256 hash of the trader's accepted rules, a
    rule count and a version. Only the trader can write it: `upsert_rulebook` is signed in the
    trader's own wallet on the web page.
  - `Counter` (PDA `["counter", trader]`) and `Verdict` (PDA `["verdict", trader, seq]`): each
    `check_trade` verdict (token, side, size, decision, confidence, rulebook version, evidence
    hash, entry price, horizon) is committed in strict sequence order, so a skipped or hidden
    verdict shows as a gap.
- **Guard:** `check_trade` reads the trader's rulebook account and applies rules only when the
  stored rules hash to the on-chain value.
- **Settlement:** after the horizon, the settler reads the price, labels the verdict RIGHT, WRONG or
  NEUTRAL after a 1% cost assumption, and writes the result to the verdict account, once.
  `settle_verdict` before the horizon fails on-chain.
- Oasis never executes trades, never holds funds and never asks for a private key.

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    C[Claude, Cursor or any MCP client]
    W[Web app: Next.js and wallet adapter]
  end
  subgraph Server["Oasis server (Railway)"]
    M[MCP tools]
    A[Web API]
    I[Ingest: swaps to positions and PnL]
    F[Point-in-time features and evidence]
    G[Bull, Bear, Judge and grounding validator]
    P[Patterns, rules, backtests]
    S[Settler every 15 min]
  end
  CG[(CoinGecko Pro API)]
  DB[(Postgres)]
  LLM[Groq LLM]
  SOL[(Oasis program on Solana devnet)]
  C -->|Streamable HTTP| M
  W --> A
  M --> I --> F --> G --> P
  I --> CG
  F --> CG
  S --> CG
  G --> LLM
  M --> DB
  A --> DB
  S --> DB
  M -->|commit verdicts, read rulebooks| SOL
  S -->|settle verdicts| SOL
  W -->|trader signs upsert_rulebook| SOL
```

## Run it locally

Needs Node 22.12 or newer and pnpm (`corepack enable`).

```bash
git clone https://github.com/AGAkodi/Oasis.git oasis && cd oasis
pnpm install
cp .env.example .env
```

Fill `.env`:

- `COINGECKO_API_KEY`: a CoinGecko Pro key (Analyst plan or higher for the wallet endpoints).
- `GROQ_API_KEY`, `LLM_MODEL_DEBATE`, `LLM_MODEL_JUDGE`: for the agents (for example
  `openai/gpt-oss-20b` and `openai/gpt-oss-120b`). Without them grading is skipped and
  `check_trade` falls back to CAUTION.
- `OASIS_PROGRAM_ID=57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi` and
  `NEXT_PUBLIC_OASIS_PROGRAM_ID` (same value) to use the deployed devnet program.
- Optional `AGENT_KEYPAIR_PATH`: a devnet keypair allowed by the program's config to commit and
  settle verdicts. Without it, `check_trade` returns its verdict with `committed: false`.
- Optional `DATABASE_URL` (Postgres). Empty uses an embedded database in `server/.data`.

Then:

```bash
pnpm build
pnpm test
pnpm --filter @oasis/server mcp        # MCP over stdio
pnpm --filter @oasis/server mcp:http   # MCP, web API and settler on http://localhost:3000
NEXT_PUBLIC_SERVER_URL=http://localhost:3000 pnpm --filter @oasis/web dev   # http://localhost:3001
```

For the web app against a local server, set `WEB_ORIGIN=http://localhost:3001` in `.env`.

### Build and deploy your own program (optional)

The program is in `programs/oasis`. Toolchain: Anchor CLI 1.2.1 and Solana CLI 4.1.2 (pinned in
`Anchor.toml`) with a recent stable Rust. On Linux or WSL:

```bash
solana config set --url devnet
solana-keygen new -o target/deploy/oasis-keypair.json   # your own program ID
anchor keys sync                                         # writes the ID into the program and Anchor.toml
anchor build
anchor test --skip-build --skip-deploy                   # LiteSVM tests, no validator needed
anchor deploy --provider.cluster devnet
```

Set `OASIS_PROGRAM_ID` to the new ID, point `AGENT_KEYPAIR_PATH` at a funded devnet key, and run
`pnpm --filter @oasis/server chain:init` once to create the config with that key as the agent.

## Limits

- **Sample sizes are small.** Every pattern, rule, backtest and score shows its n. A pattern from 5
  positions is a hint, not proof. Backtests describe the past only.
- **Some data is current only.** Liquidity, GT Score, holder distribution and mint and freeze
  authority cannot be rebuilt for a past moment, so they are `null` for entries older than 6 hours
  and used only in live checks.
- **Settlement prices are app-attested CoinGecko reads, not an oracle.** The agent key writes them;
  anyone can compare them with CoinGecko's price history.
- **Devnet only.** Verdicts and rulebooks live on Solana devnet.
- **Free LLM tier.** The hosted server uses Groq's free tier, so grading stops at the daily token
  limit and resumes on the next call. When the agents are unavailable, `check_trade` gives CAUTION,
  labelled as a fallback.
- **Wallet size.** At most 6,000 swaps per analysis; for very active wallets the output states the
  span actually covered.

## Provenance

Built from 1 Dec 2026 in this repository for the Long Tail hackathon. No code, prompt or idea was
reused from the author's earlier RYO build ("Strata"); `DECISIONS.md` records this along with every
non-obvious decision and library version.

## Attribution

Data by [CoinGecko](https://www.coingecko.com). Scores, rules and verdicts are Oasis's own
analysis, not CoinGecko data, a prediction or financial advice.
