// Independent second-rater workflow (addendum rules 9–10): blind packets, adjudication that preserves the
// original labels, and a gold set frozen only after adjudication.
import { z } from 'zod';
import type { EvalCase } from './case.js';
import { shuffle } from './stats.js';

export interface BlindItem {
  /** Opaque id; the mapping to caseId stays with the coordinator. */
  itemId: string;
  intent: string;
  /** Persona and session defaults (rule 9), so the rater judges with the same context as the system. */
  context: Record<string, unknown>;
  input: unknown;
  output: unknown;
  rubric?: string;
}

/** Builds a blind packet: no expected answers, no first-rater labels, no model names, seeded order. */
export function blindPacket(
  items: readonly { case: EvalCase; output: unknown }[],
  seed: number,
): { packet: BlindItem[]; key: Record<string, string> } {
  const ordered = shuffle(items, seed);
  const key: Record<string, string> = {};
  const packet = ordered.map((it, i) => {
    const itemId = `item-${String(i + 1).padStart(3, '0')}`;
    key[itemId] = it.case.caseId;
    return {
      itemId,
      intent: it.case.intent,
      context: it.case.context,
      input: it.case.input,
      output: it.output,
      ...(it.case.rubric ? { rubric: it.case.rubric } : {}),
    };
  });
  return { packet, key };
}

export const AdjudicationSchema = z.strictObject({
  caseId: z.string(),
  raterA: z.string(),
  raterB: z.string(),
  /** Originals are kept verbatim; adjudication never overwrites them. */
  labelA: z.string(),
  labelB: z.string(),
  final: z.string(),
  rationale: z.string().min(3).max(500),
  adjudicator: z.string(),
  decidedAt: z.iso.date(),
});
export type Adjudication = z.infer<typeof AdjudicationSchema>;

/** Freezes gold labels. Every disagreement must be adjudicated first; agreements pass through. */
export function freezeGold(
  labels: readonly { caseId: string; labelA: string; labelB: string }[],
  adjudications: readonly Adjudication[],
): Record<string, { label: string; adjudicated: boolean }> {
  const byCase = new Map(adjudications.map((a) => [a.caseId, AdjudicationSchema.parse(a)]));
  const gold: Record<string, { label: string; adjudicated: boolean }> = {};
  for (const l of labels) {
    if (l.labelA === l.labelB) gold[l.caseId] = { label: l.labelA, adjudicated: false };
    else {
      const adj = byCase.get(l.caseId);
      if (!adj) throw new Error(`Disagreement on ${l.caseId} is not adjudicated`);
      if (adj.labelA !== l.labelA || adj.labelB !== l.labelB)
        throw new Error(`Adjudication for ${l.caseId} does not preserve the original labels`);
      gold[l.caseId] = { label: adj.final, adjudicated: true };
    }
  }
  return gold;
}
