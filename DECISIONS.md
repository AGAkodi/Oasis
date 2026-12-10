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
