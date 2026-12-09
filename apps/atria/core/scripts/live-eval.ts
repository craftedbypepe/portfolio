// Stage B live evaluation for Atria (SIE-151). Dry run by default ($0): prints the plan and its worst case.
//   bun scripts/live-eval.ts                                        # dry run, no call
//   bun scripts/live-eval.ts --live --confirm atria-length-2026-12     # real calls, needs ANTHROPIC_API_KEY
// The key comes from the owner's own shell, never from git, chat or Vercel. Spend is capped by the plan.
import { join } from 'node:path';
import { liveEvalMain } from '@portfolio/agent/live';
import { atriaRuntime, FACTS } from '../src/domain.js';
import { atriaLiveComposer, LIVE_PROMPT_VERSION } from '../src/live.js';

const root = join(import.meta.dirname, '..');
const evalsDir = join(root, 'evals', 'live');

process.exit(
  await liveEvalMain({
    evalsDir,
    // Ran on prompt v2. The prompt is now v3 (SIE-113), so this refuses (exit 2, no call) until a new owner-approved plan on v3 exists.
    planFile: join(evalsDir, 'atria-length.plan.json'),
    factsFile: join(root, 'data', 'facts.json'),
    promptVersion: LIVE_PROMPT_VERSION,
    registry: atriaRuntime().registry,
    allowedSources: new Set(FACTS.sources.map((s) => s.id)),
    composer: (modelFor) => atriaLiveComposer(modelFor),
    argv: process.argv.slice(2),
  }),
);
