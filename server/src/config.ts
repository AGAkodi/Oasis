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
  DATABASE_URL: optionalString,
  SOLANA_RPC_URL: z.preprocess(emptyToUndefined, z.url().default('https://api.devnet.solana.com')),
  OASIS_PROGRAM_ID: optionalString,
  AGENT_KEYPAIR_PATH: optionalString,
  PUBLIC_BASE_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  TELEGRAM_BOT_TOKEN: optionalString,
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
