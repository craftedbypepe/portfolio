// Stage B live evaluation for the Portfolio Site (SIE-151). Dry run by default ($0): prints the plan and its worst case.
//   bun scripts/live-eval.ts                                                 # dry run, no call
//   bun scripts/live-eval.ts --live --confirm portfolio-site-step2-2026-12    # real calls, needs ANTHROPIC_API_KEY
// The key comes from the owner's own shell, never from git, chat or Vercel. Spend is capped by the plan.
import { join } from 'node:path';
import { liveEvalMain } from '@portfolio/agent/live';
import { ALLOWED_SOURCES, portfolioSiteRuntime } from '../src/domain.js';
import { LIVE_PROMPT_VERSION, portfolioSiteLiveComposer } from '../src/live.js';

const root = join(import.meta.dirname, '..');
const evalsDir = join(root, 'evals', 'live');

process.exit(
  await liveEvalMain({
    evalsDir,
    planFile: join(evalsDir, 'portfolio-site-step2.plan.json'),
    factsFile: join(root, 'data', 'facts.json'),
    promptVersion: LIVE_PROMPT_VERSION,
    registry: portfolioSiteRuntime().registry,
    allowedSources: ALLOWED_SOURCES,
    composer: portfolioSiteLiveComposer,
    argv: process.argv.slice(2),
    // Step 2 (SIE-151): 6 projects × 5 cases × 3 runs per model.
    forecastCallsPerModel: 90,
  }),
);
