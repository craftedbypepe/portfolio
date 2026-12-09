// Habitat deterministic eval suite ($0, SIE-117): PRD v2 §J FE cases from evals/cases.json plus pipeline cases
// generated from the deterministic tools (scripts/cases.ts). No model call; `--live` refuses. Habitat has no
// router, so there are no FE-02 cases.
//   bun scripts/eval.ts                     # run, compare with evals/baseline.json
//   bun scripts/eval.ts --update-baseline   # only after reviewing evals/results/deterministic.md
import { runSuite } from '@portfolio/evals';
import { habitatRuntime } from '../src/domain.js';
import { EVALS_DIR, habitatCases } from './cases.js';

process.exit(
  await runSuite({
    name: 'habitat',
    root: EVALS_DIR,
    cases: habitatCases(),
    ctx: { registry: habitatRuntime().registry },
    argv: process.argv.slice(2),
  }),
);
