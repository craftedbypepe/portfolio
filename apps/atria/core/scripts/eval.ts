// Atria deterministic eval suite ($0, SIE-113): static FE cases plus pipeline cases built from the deterministic
// tools (scripts/eval-cases.ts), scored with the Atria registry. No router (no FE-02), no model call.
//   bun scripts/eval.ts                     # run, write evals/results/, compare with evals/baseline.json
//   bun scripts/eval.ts --update-baseline   # only after reviewing evals/results/deterministic.md
import { runSuite } from '@portfolio/evals';
import { atriaRuntime } from '../src/domain.js';
import { atriaEvalCases, EVALS_DIR } from './eval-cases.js';

process.exit(
  await runSuite({
    name: 'atria',
    root: EVALS_DIR,
    cases: atriaEvalCases(),
    ctx: { registry: atriaRuntime().registry },
    argv: process.argv.slice(2),
  }),
);
