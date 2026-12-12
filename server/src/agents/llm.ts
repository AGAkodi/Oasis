import type { z } from 'zod';
import type { Config } from '../config.js';
import { requireKey } from '../config.js';
import { silentLogger, type Logger } from '../log.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompleteOptions {
  model: string;
  /** CLAUDE.md section 9: 0.2 or less. */
  temperature?: number;
  timeoutMs?: number;
  maxTokens?: number;
}

export interface Completion<T> {
  data: T;
  raw: string;
  model: string;
}

export class LlmError extends Error {
  override name = 'LlmError';
}

/** One provider interface for every model call. Output is JSON validated with zod. */
export interface LlmProvider {
  readonly name: string;
  complete<S extends z.ZodType>(
    messages: ChatMessage[],
    schema: S,
    opts: CompleteOptions,
  ): Promise<Completion<z.infer<S>>>;
}

export const MAX_TEMPERATURE = 0.2;

/** Strip ```json fences if a model adds them, then parse. */
export function parseJsonLoose(text: string): unknown {
  const t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(t);
}

export class GroqProvider implements LlmProvider {
  readonly name = 'groq';
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly log: Logger = silentLogger,
    private readonly baseUrl = 'https://api.groq.com/openai/v1',
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
    /** Optional Groq `reasoning_effort` for reasoning models; omitted when undefined. */
    private readonly reasoningEffort?: 'low' | 'medium' | 'high',
  ) {}

  async complete<S extends z.ZodType>(
    messages: ChatMessage[],
    schema: S,
    opts: CompleteOptions,
  ): Promise<Completion<z.infer<S>>> {
    const temperature = Math.min(opts.temperature ?? MAX_TEMPERATURE, MAX_TEMPERATURE);
    let msgs = messages;
    let lastErr: unknown;
    let rateWaits = 0;
    let netRetries = 0;
    // One call plus one retry (TODO phase 4). Waiting out a rate limit does not use up the retry.
    for (let attempt = 0; attempt < 2;) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 90_000);
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: opts.model,
            messages: msgs,
            temperature,
            max_completion_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
            // reasoning_effort low/medium/high is a gpt-oss setting; other models do not take it.
            ...(this.reasoningEffort && opts.model.includes('gpt-oss')
              ? { reasoning_effort: this.reasoningEffort }
              : {}),
            response_format: { type: 'json_object' },
          }),
        });
        const text = redactIds(await res.text());
        if (res.status === 429 && exceedsLimit(text)) {
          // Groq counts prompt + max_completion_tokens; waiting can never make this fit.
          throw new LlmError(
            `Groq 429: request is larger than the per-minute token limit: ${text.slice(0, 200)}`,
          );
        }
        if (res.status === 429 && isDailyLimit(text)) {
          throw new DailyLimitError(
            opts.model,
            `Groq daily token limit reached for ${opts.model}; try again later or use a higher tier: ${text.slice(0, 200)}`,
          );
        }
        if (res.status === 429 && rateWaits < MAX_RATE_WAITS) {
          rateWaits++;
          const ms = rateLimitWaitMs(res.headers.get('retry-after'), text);
          this.log.info('llm rate limited, waiting', { model: opts.model, wait_ms: ms });
          await this.sleep(ms);
          continue;
        }
        if (res.status === 400 && text.includes('json_validate_failed')) {
          // Groq rejected the model's own reply as invalid JSON: a bad output, retried with feedback.
          let failed = '';
          try {
            failed =
              (JSON.parse(text) as { error?: { failed_generation?: string } }).error
                ?.failed_generation ?? '';
          } catch {
            /* body not JSON: keep empty */
          }
          throw new OutputError('Model output was not valid JSON (json_validate_failed)', failed);
        }
        if (!res.ok) throw new LlmError(`Groq ${res.status}: ${text.slice(0, 300)}`);
        const body = JSON.parse(text) as {
          choices?: { message?: { content?: string } }[];
          model?: string;
        };
        const raw = body.choices?.[0]?.message?.content ?? '';
        let json: unknown;
        try {
          json = parseJsonLoose(raw);
        } catch {
          throw new OutputError('Model output was not valid JSON', raw);
        }
        const parsed = schema.safeParse(json);
        if (!parsed.success) {
          throw new OutputError(
            `Model output failed schema: ${parsed.error.issues
              .slice(0, 5)
              .map((i) => `${i.path.join('.')}: ${i.message}`)
              .join('; ')}`,
            raw,
          );
        }
        return { data: parsed.data, raw, model: body.model ?? opts.model };
      } catch (e) {
        lastErr = e;
        // A spent daily budget will not come back within this call.
        if (e instanceof DailyLimitError) throw e;
        // A dropped connection or timeout says nothing about the request: back off and resend
        // without using up the attempt, a bounded number of times.
        if (isNetworkError(e) && netRetries < MAX_NET_RETRIES) {
          const ms = Math.min(60_000, 5_000 * 2 ** netRetries);
          netRetries++;
          this.log.warn('llm network error, retrying', {
            model: opts.model,
            wait_ms: ms,
            error: describeError(e),
          });
          await this.sleep(ms);
          continue;
        }
        attempt++;
        this.log.warn('llm attempt failed', {
          attempt,
          model: opts.model,
          error: describeError(e),
        });
        // Feed a schema error back so the retry can fix it instead of repeating it.
        if (e instanceof OutputError) {
          msgs = [
            ...messages,
            { role: 'assistant', content: e.raw.slice(0, 4000) },
            {
              role: 'user',
              content: `${e.message}. Reply again with the complete JSON object, every required field included.`,
            },
          ];
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr instanceof Error ? lastErr : new LlmError(String(lastErr));
  }
}

/** Provider error bodies can carry account identifiers; never pass them on. */
export function redactIds(text: string): string {
  return text.replace(/\borg_[A-Za-z0-9]+/g, 'org_[redacted]');
}

/** The model's tokens-per-day (or requests-per-day) budget is spent. */
export class DailyLimitError extends LlmError {
  override name = 'DailyLimitError';
  constructor(
    readonly model: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * On a free tier each model has its own daily token budget. When the asked model's budget is spent,
 * try the next model in `fallbacks` (from LLM_MODEL_FALLBACKS). The model that answered is returned
 * in `Completion.model`, so stored grades name it. A spent model is skipped for `cooldownMs`.
 */
export class FallbackProvider implements LlmProvider {
  readonly name: string;
  private readonly spentUntil = new Map<string, number>();
  constructor(
    private readonly inner: LlmProvider,
    private readonly fallbacks: string[],
    private readonly log: Logger = silentLogger,
    private readonly now: () => number = Date.now,
    private readonly cooldownMs = 60 * 60 * 1000,
  ) {
    this.name = inner.name;
  }

  async complete<S extends z.ZodType>(
    messages: ChatMessage[],
    schema: S,
    opts: CompleteOptions,
  ): Promise<Completion<z.infer<S>>> {
    const order = [opts.model, ...this.fallbacks.filter((m) => m !== opts.model)];
    let last: DailyLimitError | null = null;
    for (const model of order) {
      if ((this.spentUntil.get(model) ?? 0) > this.now()) continue;
      try {
        return await this.inner.complete(messages, schema, { ...opts, model });
      } catch (e) {
        if (!(e instanceof DailyLimitError)) throw e;
        last = e;
        this.spentUntil.set(model, this.now() + this.cooldownMs);
        this.log.warn('llm daily limit, trying next model', { model });
      }
    }
    throw (
      last ??
      new DailyLimitError(
        opts.model,
        `Groq daily token limit reached for ${order.join(', ')}; try again later or use a higher tier`,
      )
    );
  }
}

class OutputError extends LlmError {
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
  }
}

export const MAX_RATE_WAITS = 30;
export const MAX_NET_RETRIES = 5;

/** `fetch failed` (connection reset, DNS, TLS) or our own timeout abort. */
export function isNetworkError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return true;
  return e instanceof TypeError && /fetch failed/i.test(e.message);
}

/** Error message plus its cause (undici puts the real reason, e.g. ECONNRESET, in `cause`). */
export function describeError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const cause = e.cause instanceof Error ? `${e.cause.name}: ${e.cause.message}` : '';
  return cause ? `${e.message} (${cause})` : e.message;
}

/**
 * Output cap. Groq counts prompt + this cap against the per-minute token limit (8000 on the free
 * tier), so it must leave room for a ~5k-token prompt plus a retry's feedback.
 */
export const DEFAULT_MAX_TOKENS = 1800;

/** True when Groq says a single request needs more tokens than the whole per-minute limit. */
/** Groq says the tokens-per-day (or requests-per-day) budget is spent: waiting minutes will not help. */
export function isDailyLimit(body: string): boolean {
  return /per day \((TPD|RPD)\)/.test(body);
}

export function exceedsLimit(body: string): boolean {
  const m = /Limit (\d+), Used \d+, Requested (\d+)/.exec(body);
  return m !== null && Number(m[2]) > Number(m[1]);
}

/** Wait time for a 429: Retry-After header, else Groq's "try again in 25.8s" text, else 10 s. Max 90 s. */
export function rateLimitWaitMs(retryAfter: string | null, body: string): number {
  const header = Number(retryAfter);
  if (Number.isFinite(header) && header > 0) return Math.min(90_000, header * 1000 + 250);
  const m = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(body);
  if (m) return Math.min(90_000, Math.ceil((Number(m[1] ?? 0) * 60 + Number(m[2])) * 1000) + 250);
  return 10_000;
}

export interface AgentModels {
  debate: string;
  judge: string;
}

export function createLlm(config: Config, log?: Logger): { llm: LlmProvider; models: AgentModels } {
  if (config.LLM_PROVIDER !== 'groq')
    throw new LlmError(`Unsupported LLM_PROVIDER ${config.LLM_PROVIDER}`);
  const groq = new GroqProvider(
    requireKey(config, 'GROQ_API_KEY'),
    fetch,
    log,
    undefined,
    undefined,
    config.LLM_REASONING_EFFORT,
  );
  const fallbacks = (config.LLM_MODEL_FALLBACKS ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  return {
    llm: fallbacks.length ? new FallbackProvider(groq, fallbacks, log) : groq,
    models: {
      debate: requireKey(config, 'LLM_MODEL_DEBATE'),
      judge: requireKey(config, 'LLM_MODEL_JUDGE'),
    },
  };
}
