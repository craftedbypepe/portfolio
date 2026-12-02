// Mosaic deterministic eval suite ($0): PRD v2 §J FE cases plus every signature-journey composition as a
// pipeline case. Uses the Mosaic registry and the Mosaic router (FE-02).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSuite, type EvalCase } from '@portfolio/evals';
import {
  compose,
  INITIAL_STATE,
  mosaicRuntime,
  nextState,
  route,
  SIDE_SCENARIOS,
  SIGNATURE_JOURNEY,
  type MosaicState,
} from '../src/index.js';

const root = join(import.meta.dirname, '..', 'evals');
const fixed = JSON.parse(readFileSync(join(root, 'cases.json'), 'utf8')) as EvalCase[];

const journeyCases: EvalCase[] = [];
let state: MosaicState = INITIAL_STATE;
for (const [i, message] of [...SIGNATURE_JOURNEY, ...SIDE_SCENARIOS].entries()) {
  const r = route(message, state);
  const spec = compose(r, state);
  state = nextState(state, r, spec);
  journeyCases.push({
    caseId: `MOS-J-${String(i + 1).padStart(2, '0')}`,
    project: 'mosaic',
    fids: ['F-02'],
    intent: r.intent,
    mechanic: 'pipeline',
    stratum: r.intent === 'unsupported' || r.intent === 'ambiguous' ? 'negative' : 'positive',
    agentCall: r.agentCall,
    answerable: true,
    context: {},
    input: spec,
    expected: {
      behavior: `"${message}" composes a valid surface (deterministic stand-in composer)`,
      verdict: 'pass',
    },
    acceptableAlternatives: [],
    prohibited: [],
    stateAssertions: [],
    source: 'PRD v2 §F signature journey',
  });
}

const rt = mosaicRuntime();
process.exit(
  await runSuite({
    name: 'mosaic',
    root,
    cases: [...fixed, ...journeyCases],
    ctx: {
      registry: rt.registry,
      router: (input, ctx) =>
        route(String(input), { ...INITIAL_STATE, ...(ctx as Partial<MosaicState>) }),
    },
    argv: process.argv.slice(2),
  }),
);
