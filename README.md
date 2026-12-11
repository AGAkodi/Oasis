# Oasis

MCP server for Solana traders: autopsy past trades, sign a rulebook on-chain, guard new trades.

Work in progress for the CoinGecko x Superteam Long Tail hackathon. Built from 1 Dec 2026.
See `TODO.md` for status and `DECISIONS.md` for decisions.

## Live

- MCP (Streamable HTTP): `https://oasis-server-production-9e6978f5.up.railway.app/mcp`
- Web (rulebook signing and track record): https://oasis-web-production-4cad5e8b.up.railway.app
- Health: https://oasis-server-production-9e6978f5.up.railway.app/health
- Solana program (devnet): `57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi`

## Run locally

Needs Node 22.12 or newer and pnpm (`corepack enable`).

```bash
git clone https://github.com/AGAkodi/Oasis.git oasis && cd oasis
pnpm install
cp .env.example .env
```

Fill `.env`:

- `COINGECKO_API_KEY`: a CoinGecko Pro key (Analyst plan or higher for the wallet endpoints).
- `GROQ_API_KEY`, `LLM_MODEL_DEBATE`, `LLM_MODEL_JUDGE`: for the Bull, Bear and Judge agents
  (for example `openai/gpt-oss-20b` and `openai/gpt-oss-120b`). Without them, grading is skipped.
- `OASIS_PROGRAM_ID=57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi` and
  `NEXT_PUBLIC_OASIS_PROGRAM_ID` (same value): reads the devnet program.
- Optional `AGENT_KEYPAIR_PATH`: a devnet keypair file allowed by the program to commit and settle
  verdicts. Without it, `check_trade` returns its verdict with `committed: false`.
- Optional `DATABASE_URL` (Postgres). Empty uses a local embedded database in `server/.data`.

Then:

```bash
pnpm build
pnpm test
pnpm --filter @oasis/server mcp        # MCP over stdio
pnpm --filter @oasis/server mcp:http   # MCP + web API on http://localhost:3000
NEXT_PUBLIC_SERVER_URL=http://localhost:3000 pnpm --filter @oasis/web dev   # http://localhost:3001
```

For the web app against a local server, set `WEB_ORIGIN=http://localhost:3001` in `.env`.
Client setup (Claude Desktop, Claude Code, Cursor) is in `server/README.md`.

Data by CoinGecko. Scores and verdicts are Oasis's own analysis, not CoinGecko data or financial
advice.
