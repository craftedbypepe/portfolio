// Atelier deterministic eval suite ($0, SIE-115): static FE cases from evals/cases.json plus pipeline cases built
// from the deterministic tools (scripts/eval-cases.ts). No model call, no router (Atelier has none, so no FE-02).
//   bun run eval                      # run, write evals/results/, compare with evals/baseline.json
//   bun run eval --update-baseline    # only after reviewing evals/results/deterministic.md
import { runSuite } from '@portfolio/evals';
import { atelierRuntime } from '../src/domain.js';
import { atelierCases, evalsDir } from './eval-cases.js';

process.exit(
  await runSuite({
    name: 'atelier',
    root: evalsDir,
    cases: atelierCases(),
    ctx: { registry: atelierRuntime().registry },
    argv: process.argv.slice(2),
  }),
);
