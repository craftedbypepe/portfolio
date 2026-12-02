// Test case contract (Evaluation Framework v1.0 "Test case contract", plus Stage A addendum rules 2–4, 7, 9).
// One schema for every project. Cases are data (JSON under cases/), never code.
import { z } from 'zod';

/** Who or what produces the result being scored. Recorded results are never reported as live. */
export const EvalMode = z.enum(['deterministic', 'recorded', 'live', 'human']);
export type EvalMode = z.infer<typeof EvalMode>;

export const EvalCaseSchema = z.strictObject({
  caseId: z.string().regex(/^[A-Z]{2,5}-[A-Z0-9-]{2,24}$/),
  project: z.enum(['shared', 'mosaic', 'atelier', 'atria', 'habitat', 'forma', 'portfolio-site']),
  /** PRD feature IDs (F-xx) and/or regression IDs (FE-xx). */
  fids: z.array(z.string().regex(/^(F|FE|SF)-?\d{2}[a-z]?$/)).min(1),
  /** Intent from the project's intent registry (rule 2: each intent has a definition and boundary example). */
  intent: z.string().min(2).max(40),
  /** FE mechanic that scores this case. */
  mechanic: z.enum(['FE-01', 'FE-02', 'FE-08', 'FE-09', 'FE-11', 'pipeline']),
  /** Positive cases should pass; negative cases must be rejected or flagged (rule 7: ≥30% negatives). */
  stratum: z.enum(['positive', 'negative']),
  /** Rule 3: whether the correct behaviour involves an agent (model) call at all. */
  agentCall: z.boolean(),
  /** Rule 4: whether the corpus can answer this at all. */
  answerable: z.boolean(),
  /** Rule 9: persona and session defaults the rater and the system both see. */
  context: z.record(z.string(), z.unknown()).default({}),
  input: z.unknown(),
  fixture: z.string().max(200).optional(),
  expected: z.strictObject({
    behavior: z.string().min(3).max(300),
    verdict: z.enum(['pass', 'reject', 'flag']),
    codes: z.array(z.string()).optional(),
  }),
  acceptableAlternatives: z.array(z.string().max(200)).default([]),
  prohibited: z.array(z.string().max(200)).default([]),
  stateAssertions: z.array(z.string().max(200)).default([]),
  /** Human rubric for model-dependent cases (0 wrong/unusable, 1 partial, 2 useful). Empty for deterministic. */
  rubric: z.string().max(500).optional(),
  source: z
    .string()
    .max(200)
    .describe('Where the case comes from, e.g. BE-MOS-007 or "hand-written"'),
});
export type EvalCase = z.infer<typeof EvalCaseSchema>;

/** Four-way claim severity (addendum rule 6). Binary is reported only as a secondary view. */
export const ClaimSeverity = z.enum([
  'supported',
  'unsupported_minor',
  'unsupported_material',
  'contradicted',
]);
export type ClaimSeverity = z.infer<typeof ClaimSeverity>;
export const binaryOf = (s: ClaimSeverity): 'supported' | 'unsupported' =>
  s === 'supported' ? 'supported' : 'unsupported';
