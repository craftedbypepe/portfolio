// Stage B live evaluation for Mosaic (SIE-151). Dry run by default ($0): prints the plan and its worst case.
//   bun scripts/live-eval.ts                                         # dry run, no call
//   bun scripts/live-eval.ts --live --confirm mosaic-repilot-2026-12   # real calls, needs ANTHROPIC_API_KEY
// The current plan is the re-pilot (prompt v2, approved 2026-12-06). The completed v1 pilot stays as evidence.
// The key comes from the owner's own shell, never from git, chat or Vercel. Spend is capped by the plan.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { liveModel } from '@portfolio/agent/live';
import { LivePlanSchema, runLiveSuite } from '@portfolio/evals';
import { FACTS, mosaicRuntime } from '@portfolio/mosaic-core';
import { LIVE_PROMPT_VERSION, mosaicLiveComposer } from '../src/live.js';

const evals = join(import.meta.dirname, '..', '..', 'core', 'evals', 'live');
const planFile = join(evals, 'mosaic-repilot.plan.json');
const plan = LivePlanSchema.parse(JSON.parse(readFileSync(planFile, 'utf8')));

// A plan is tied to one prompt and one fact set: refuse if either changed since it was written.
const facts = createHash('sha256')
  .update(readFileSync(join(import.meta.dirname, '..', '..', 'core', 'data', 'facts.json')))
  .digest('hex');
if (
  plan.promptVersion !== LIVE_PROMPT_VERSION ||
  plan.fixtureVersion !== `facts-sha256-${facts.slice(0, 12)}`
) {
  console.error(
    'Refused: the plan does not match the current prompt version or fact set. Nothing was called.',
  );
  process.exit(2);
}

process.exit(
  await runLiveSuite({
    planFile,
    resultsDir: join(evals, 'runs'),
    registry: mosaicRuntime().registry,
    allowedSources: new Set(FACTS.sources.map((s) => s.id)),
    composer: (p) =>
      mosaicLiveComposer(p, (model) => liveModel(model, process.env['ANTHROPIC_API_KEY'] ?? '')),
    keyEnv: 'ANTHROPIC_API_KEY',
    commit: execSync('git rev-parse --short HEAD').toString().trim(),
    argv: process.argv.slice(2),
    // Step 2 (SIE-151): 6 projects × 5 cases × 3 runs per model.
    forecastCallsPerModel: 90,
  }),
);
