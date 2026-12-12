import { BANDS, FEATURE_KEYS, FEATURE_LABELS } from '@oasis/shared';
import type { ChatMessage, LlmProvider, AgentModels } from './llm.js';
import { loadPrompt, type AgentRole } from './prompts.js';
import {
  agentOutputSchema,
  judgeOutputSchema,
  type AgentOutput,
  type JudgeOutput,
  type Mode,
} from './schemas.js';
import { runGrounded, validateOutput, type EvidenceItem, type Grounded } from './validate.js';

export const AGENT_TEMPERATURE = 0.2;

/** Band definitions as citable evidence (ids `def_<feature>`), so band edges can be quoted. */
export function definitionEvidence(): EvidenceItem[] {
  return FEATURE_KEYS.map((k) => ({
    id: `def_${k}`,
    field: `${k}_bands`,
    value: `${FEATURE_LABELS[k]} bands: ${BANDS[k].map((b) => b.label).join(' | ')}`,
    as_of: null,
  }));
}

export interface DebateInput {
  mode: Mode;
  /** JSON given to every agent: features, evidence (with ids), similar positions. */
  payload: Record<string, unknown>;
  /** Every evidence item the agents may cite, keyed by id. */
  evidence: Map<string, EvidenceItem>;
}

export interface DebateResult {
  bull: Grounded<AgentOutput>;
  bear: Grounded<AgentOutput>;
  judge: Grounded<JudgeOutput>;
  partially_grounded: boolean;
  /** Models that answered, comma-separated when a fallback stood in. */
  models: AgentModels;
}

function blankField<T extends Record<string, unknown>>(out: T, field: string): T {
  return field in out ? { ...out, [field]: '' } : out;
}

/**
 * Bull and Bear in parallel, each grounded (validate, one retry, drop), then the Judge on the
 * grounded arguments, grounded the same way. No raw API responses and nothing after the entry is
 * ever in `payload`.
 */
export async function runDebate(
  llm: LlmProvider,
  models: AgentModels,
  input: DebateInput,
): Promise<DebateResult> {
  const allIds = [...input.evidence.keys()];
  // Models that actually answered (a fallback may stand in when a daily budget is spent).
  const used = { debate: new Set<string>(), judge: new Set<string>() };
  // Compact JSON: free-tier token-per-minute limits are tight.
  const userJson = JSON.stringify(input.payload);

  const agent = <T extends AgentOutput>(
    role: AgentRole,
    model: string,
    schema: import('zod').ZodType<T>,
    extraUser?: string,
  ) => {
    let last: string | null = null;
    return async (feedback: string | null): Promise<T> => {
      const messages: ChatMessage[] = [
        { role: 'system', content: loadPrompt(role) },
        { role: 'user', content: `mode: ${input.mode}\n\n${extraUser ?? ''}INPUT:\n${userJson}` },
      ];
      if (feedback && last) {
        messages.push({ role: 'assistant', content: last }, { role: 'user', content: feedback });
      }
      const res = await llm.complete(messages, schema, { model, temperature: AGENT_TEMPERATURE });
      used[role === 'judge' ? 'judge' : 'debate'].add(res.model);
      last = res.raw;
      return res.data;
    };
  };

  const debateFields = (o: AgentOutput) => [
    { name: 'stance', text: o.stance, ids: allIds },
    { name: 'invalidation', text: o.invalidation, ids: allIds },
  ];

  const grounded = (role: 'bull' | 'bear') =>
    runGrounded<AgentOutput>(
      agent(role, models.debate, agentOutputSchema),
      (o) => validateOutput(o, input.evidence, debateFields(o)),
      blankField,
    );
  // Sequential, not parallel: both use the same model and its per-minute token budget.
  const bull = await grounded('bull');
  const bear = await grounded('bear');

  const debateText =
    `BULL (grounded${bull.partially_grounded ? ', some claims removed' : ''}):\n${JSON.stringify(bull.output)}\n\n` +
    `BEAR (grounded${bear.partially_grounded ? ', some claims removed' : ''}):\n${JSON.stringify(bear.output)}\n\n`;

  const jSchema = judgeOutputSchema(input.mode);
  const judge = await runGrounded<JudgeOutput>(
    agent(
      'judge',
      models.judge,
      jSchema as unknown as import('zod').ZodType<JudgeOutput>,
      debateText,
    ),
    (o) =>
      validateOutput(o, input.evidence, [
        ...debateFields(o),
        { name: 'reason', text: o.reason, ids: o.deciding_evidence_ids },
        // deciding ids must exist even if the reason has no numbers
        { name: 'deciding_evidence_ids', text: '', ids: o.deciding_evidence_ids },
      ]),
    (o, field) =>
      field === 'deciding_evidence_ids'
        ? {
            ...o,
            deciding_evidence_ids: o.deciding_evidence_ids.filter((id) => input.evidence.has(id)),
          }
        : blankField(o, field),
  );

  return {
    bull: bull,
    bear: bear,
    judge,
    partially_grounded:
      bull.partially_grounded || bear.partially_grounded || judge.partially_grounded,
    models: {
      debate: [...used.debate].join(',') || models.debate,
      judge: [...used.judge].join(',') || models.judge,
    },
  };
}
