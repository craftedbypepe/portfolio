// Recorded regressions from Stage B live runs (SIE-151): real model outputs, kept as data and replayed through the
// live scorer at $0. Mode "recorded": a replay is never a live result. Each project keeps its own fixture file
// (domain data stays in apps/*); this file only defines the shape and the replay.
import type { Registry } from '@portfolio/genui';
import { z } from 'zod';
import { scoreLive, type LivePlan } from './live.js';

const Scored = z.strictObject({ outcome: z.string(), problems: z.array(z.string()) });

export const LiveRegressionSchema = z.strictObject({
  id: z.string().regex(/^[A-Z]{2,5}-R-\d{2}$/),
  /** What went wrong (or, for a fixed false alarm, what the run got wrong about the output). */
  cause: z.string().min(3).max(200),
  caseId: z.string(),
  model: z.string(),
  run: z.number().int().min(1),
  /** The live report the output was copied from, relative to the project's evals/live folder. */
  recordedFrom: z.string(),
  /** How the live run scored it. */
  recorded: Scored,
  /** How the current scorer and cases score it. A difference from `recorded` must be explained in `cause`. */
  expected: Scored,
  /** The NDJSON the server kept, exactly as recorded. */
  ndjson: z.string(),
});
export type LiveRegression = z.infer<typeof LiveRegressionSchema>;

export const LiveRegressionFileSchema = z.strictObject({
  note: z.string(),
  /** Plan file (in the same folder) whose cases score the fixtures. */
  scoreWith: z.string(),
  fixtures: z.array(LiveRegressionSchema).min(1),
});

/** Replays one recorded output against its case in `plan`. */
export function replayRegression(
  registry: Registry,
  plan: LivePlan,
  r: LiveRegression,
  allowedSources: ReadonlySet<string>,
): { outcome: string; problems: string[] } {
  const c = plan.cases.find((x) => x.caseId === r.caseId);
  if (!c) throw new Error(`${r.id}: case ${r.caseId} is not in plan ${plan.planId}`);
  const s = scoreLive(registry, c, r.ndjson, allowedSources);
  return { outcome: s.outcome, problems: s.problems };
}
