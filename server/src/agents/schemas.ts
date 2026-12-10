import { z } from 'zod';

/** CLAUDE.md section 9: shared output shape for Bull, Bear and Judge. */
export const claimSchema = z.object({
  text: z.string().min(1),
  evidence_ids: z.array(z.string()),
});
export type Claim = z.infer<typeof claimSchema>;

export const agentOutputSchema = z.object({
  stance: z.string(),
  claims: z.array(claimSchema),
  invalidation: z.string(),
  confidence: z.number().min(0).max(1),
});
export type AgentOutput = z.infer<typeof agentOutputSchema>;

export const AUTOPSY_VERDICTS = ['GOOD_ENTRY', 'BAD_ENTRY', 'UNCLEAR'] as const;
export const CHECK_VERDICTS = ['PROCEED', 'CAUTION', 'BLOCK'] as const;
export type Mode = 'autopsy' | 'check';

export const judgeOutputSchema = (mode: Mode) =>
  agentOutputSchema.extend({
    verdict: mode === 'autopsy' ? z.enum(AUTOPSY_VERDICTS) : z.enum(CHECK_VERDICTS),
    deciding_evidence_ids: z.array(z.string()),
    reason: z.string(),
  });
export type JudgeOutput = z.infer<ReturnType<typeof judgeOutputSchema>>;
