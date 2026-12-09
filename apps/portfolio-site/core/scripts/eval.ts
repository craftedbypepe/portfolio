// Portfolio Site deterministic eval suite ($0, SIE-121): static FE cases plus pipeline, FE-11 and FE-09 cases
// generated from the fact set. No router, so no FE-02 cases. Never calls a model.
import { runSuite } from '@portfolio/evals';
import { portfolioSiteRuntime } from '../src/domain.js';
import { evalsDir, portfolioSiteEvalCases } from './eval-cases.js';

process.exit(
  await runSuite({
    name: 'portfolio-site',
    root: evalsDir,
    cases: portfolioSiteEvalCases(),
    ctx: { registry: portfolioSiteRuntime().registry },
    argv: process.argv.slice(2),
  }),
);
