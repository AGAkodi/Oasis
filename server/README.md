# Oasis MCP server

Tools: `analyze_wallet`, `get_rulebook`, `propose_rule_change`, `check_trade`, `get_track_record`.
Data by CoinGecko. Scores and verdicts are Oasis's own analysis, not CoinGecko data or financial
advice. Oasis never trades, never holds funds and never asks for a private key.

## Run

```bash
pnpm install
cp .env.example .env        # fill COINGECKO_API_KEY, GROQ_API_KEY, LLM_MODEL_DEBATE, LLM_MODEL_JUDGE
pnpm --filter @oasis/server mcp        # stdio
pnpm --filter @oasis/server mcp:http   # Streamable HTTP on http://localhost:3000/mcp, web API, settler
```

The CoinGecko key stays on the server. Clients only talk to the MCP server.

## Claude Desktop

`claude_desktop_config.json`, stdio (local):

```json
{
  "mcpServers": {
    "oasis": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/oasis/server", "exec", "tsx", "src/mcp/main.ts"]
    }
  }
}
```

HTTP (hosted), through the `mcp-remote` bridge:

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

## Cursor

`.cursor/mcp.json`, stdio:

```json
{
  "mcpServers": {
    "oasis": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/oasis/server", "exec", "tsx", "src/mcp/main.ts"]
    }
  }
}
```

HTTP:

```json
{
  "mcpServers": {
    "oasis": { "url": "https://oasis-server-production-9e6978f5.up.railway.app/mcp" }
  }
}
```

## Claude Code

```bash
claude mcp add oasis -- pnpm --silent --dir /path/to/oasis/server exec tsx src/mcp/main.ts
claude mcp add --transport http oasis https://oasis-server-production-9e6978f5.up.railway.app/mcp
```

## Notes

- `analyze_wallet` reuses stored snapshots and grades, so a repeat call only does new work.
  Grading stops after `GRADE_BUDGET_SECONDS` (default 240) and says how many positions remain;
  call it again to continue. Free LLM tiers are slow.
- Signing links use `PUBLIC_BASE_URL`. Without it, tools say the signing page is not configured.
- `check_trade` commits every verdict on Solana devnet with the agent key (`AGENT_KEYPAIR_PATH` or
  `AGENT_KEYPAIR_JSON`). The HTTP server also runs the settler every 15 minutes; `pnpm settle`
  runs it once.
- `/health` reports database, CoinGecko and Solana RPC status without exposing keys.
