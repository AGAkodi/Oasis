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
  ) {}

  async complete<S extends z.ZodType>(
    messages: ChatMessage[],
    schema: S,
    opts: CompleteOptions,
  ): Promise<Completion<z.infer<S>>> {
    const temperature = Math.min(opts.temperature ?? MAX_TEMPERATURE, MAX_TEMPERATURE);
    let lastErr: unknown;
    let waitMs = 0;
    // One call plus one retry (TODO phase 4).
    for (let attempt = 0; attempt < 2; attempt++) {
      if (waitMs) await this.sleep(waitMs);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 60_000);
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: opts.model,
            messages,
            temperature,
            response_format: { type: 'json_object' },
          }),
        });
        const text = await res.text();
        if (!res.ok) {
          // Rate limited: wait as told (max 60 s) before the single retry.
          if (res.status === 429)
            waitMs = Math.min(60_000, (Number(res.headers.get('retry-after')) || 5) * 1000);
          throw new LlmError(`Groq ${res.status}: ${text.slice(0, 300)}`);
        }
        const body = JSON.parse(text) as {
          choices?: { message?: { content?: string } }[];
          model?: string;
        };
        const raw = body.choices?.[0]?.message?.content ?? '';
        const parsed = schema.safeParse(parseJsonLoose(raw));
        if (!parsed.success) {
          throw new LlmError(
            `Model output failed schema: ${parsed.error.issues
              .slice(0, 3)
              .map((i) => `${i.path.join('.')}: ${i.message}`)
              .join('; ')}`,
          );
        }
        return { data: parsed.data, raw, model: body.model ?? opts.model };
      } catch (e) {
        lastErr = e;
        this.log.warn('llm attempt failed', {
          attempt,
          model: opts.model,
          error: e instanceof Error ? e.message : String(e),
        });
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr instanceof Error ? lastErr : new LlmError(String(lastErr));
  }
}

export interface AgentModels {
  debate: string;
  judge: string;
}

export function createLlm(config: Config, log?: Logger): { llm: LlmProvider; models: AgentModels } {
  if (config.LLM_PROVIDER !== 'groq')
    throw new LlmError(`Unsupported LLM_PROVIDER ${config.LLM_PROVIDER}`);
  return {
    llm: new GroqProvider(requireKey(config, 'GROQ_API_KEY'), fetch, log),
    models: {
      debate: requireKey(config, 'LLM_MODEL_DEBATE'),
      judge: requireKey(config, 'LLM_MODEL_JUDGE'),
    },
  };
}
