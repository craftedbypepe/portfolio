// Forma deterministic eval suite ($0, no model calls): static FE cases from evals/cases.json plus pipeline and
// FE-11 cases generated from the engine tools (scripts/eval-cases.ts). Forma has no router, so there are no FE-02
// cases. F-02 sketch recognition is blocked, so no case uses a sketch or an image.
import { runSuite } from '@portfolio/evals';
import { formaRuntime } from '../src/domain.js';
import { EVALS_ROOT, formaEvalCases } from './eval-cases.js';

process.exit(
  await runSuite({
    name: 'forma',
    root: EVALS_ROOT,
    cases: formaEvalCases(),
    ctx: { registry: formaRuntime().registry },
    argv: process.argv.slice(2),
  }),
);
