import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

/**
 * Server config. Only COINGECKO_API_KEY is required to boot: every server feature needs it.
 * Keys needed by later features (LLM, chain) are optional here and checked with `requireKey`
 * at the point of use, so e.g. `pnpm sync` works before a Groq key exists.
 */
export const configSchema = z.object({
  COINGECKO_API_KEY: z.preprocess(
    emptyToUndefined,
    z.string({ error: 'COINGECKO_API_KEY is required' }),
  ),
  LLM_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['groq']).default('groq')),
  GROQ_API_KEY: optionalString,
  LLM_MODEL_DEBATE: optionalString,
  LLM_MODEL_JUDGE: optionalString,
  /** Comma-separated models tried in order when a model's daily token budget is spent. */
  LLM_MODEL_FALLBACKS: optionalString,
  /** Optional Groq reasoning_effort for reasoning models (e.g. gpt-oss). Lower uses fewer tokens. */
  LLM_REASONING_EFFORT: z.preprocess(
    emptyToUndefined,
    z.enum(['low', 'medium', 'high']).optional(),
  ),
  DATABASE_URL: optionalString,
  SOLANA_RPC_URL: z.preprocess(emptyToUndefined, z.url().default('https://api.devnet.solana.com')),
  OASIS_PROGRAM_ID: optionalString,
  AGENT_KEYPAIR_PATH: optionalString,
  /** The devnet agent key as a JSON byte array, for hosts without a key file (Railway). */
  AGENT_KEYPAIR_JSON: optionalString,
  PUBLIC_BASE_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  /** Origin of the web app allowed to call /api (CORS), e.g. https://oasis-web.up.railway.app */
  WEB_ORIGIN: optionalString,
  TELEGRAM_BOT_TOKEN: optionalString,
  /** Phase 5 rule proposal thresholds. min_n is never allowed below 5. */
  PATTERN_MIN_N: z.preprocess(emptyToUndefined, z.coerce.number().int().min(5).default(5)),
  PATTERN_MAX_WIN_RATE: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0).max(1).default(0.3),
  ),
  /** analyze_wallet stops grading after this many seconds and reports what is left. */
  GRADE_BUDGET_SECONDS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(10).default(240),
  ),
  /** Settlement (phase 9): round-trip cost assumed when judging a verdict right or wrong. */
  SETTLE_COST_PCT: z.preprocess(emptyToUndefined, z.coerce.number().min(0).max(20).default(1)),
  SETTLER_INTERVAL_MINUTES: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).default(15),
  ),
  /** A verdict whose price stays unavailable this long after its horizon settles NEUTRAL. */
  SETTLE_PRICE_GRACE_HOURS: z.preprocess(emptyToUndefined, z.coerce.number().min(0).default(24)),
  NODE_ENV: z.preprocess(emptyToUndefined, z.string().default('development')),
});

export type Config = z.infer<typeof configSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Parse config from an env object. Throws ConfigError naming the bad keys, never their values. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n  ${problems.join('\n  ')}`);
  }
  return result.data;
}

type OptionalKey =
  | 'GROQ_API_KEY'
  | 'LLM_MODEL_DEBATE'
  | 'LLM_MODEL_JUDGE'
  | 'DATABASE_URL'
  | 'OASIS_PROGRAM_ID'
  | 'AGENT_KEYPAIR_PATH'
  | 'PUBLIC_BASE_URL'
  | 'TELEGRAM_BOT_TOKEN';

/** Fail fast when a feature needs a key that is optional at boot. */
export function requireKey(config: Config, key: OptionalKey): string {
  const value = config[key];
  if (value === undefined || value === '') {
    throw new ConfigError(`${key} is required for this command. Set it in .env.`);
  }
  return value;
}

let cached: Config | undefined;

/** Load `.env` from the repo root (if present) into process.env, then parse. */
export function loadConfig(): Config {
  if (cached) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  const envPath = resolve(here, '../../.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  cached = parseConfig(process.env);
  return cached;
}
