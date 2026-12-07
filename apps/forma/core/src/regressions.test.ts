// Recorded regressions (SIE-151): real model outputs from Stage B live runs, replayed through the live scorer at
// $0. Mode "recorded", never live. Each fixture names its cause; a change to the registry, the scorer or the cases
// that changes how one scores fails here, so the change is seen and the fixture is updated on purpose.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LivePlanSchema, LiveRegressionFileSchema, replayRegression } from '@portfolio/evals';
import { describe, expect, it } from 'vitest';
import { formaRuntime as runtime } from './domain.js';
import { allowedSources } from './live.js';

const dir = join(import.meta.dirname, '..', 'evals', 'live');
const file = LiveRegressionFileSchema.parse(
  JSON.parse(readFileSync(join(dir, 'regressions.json'), 'utf8')),
);
const plan = LivePlanSchema.parse(JSON.parse(readFileSync(join(dir, file.scoreWith), 'utf8')));
const registry = runtime().registry;
const allowed = allowedSources();

describe(`recorded regressions from Stage B live runs (scored with ${file.scoreWith})`, () => {
  for (const r of file.fixtures)
    it(`${r.id} ${r.caseId}: ${r.cause}`, () => {
      expect(replayRegression(registry, plan, r, allowed)).toEqual(r.expected);
    });

  it('every fixture comes from a committed live report and its row', () => {
    for (const r of file.fixtures) {
      const report = JSON.parse(readFileSync(join(dir, r.recordedFrom), 'utf8')) as {
        mode: string;
        rows: {
          caseId: string;
          model: string;
          run: number;
          outcome: string;
          problems: string[];
          output: { ndjson: string };
        }[];
      };
      expect(report.mode).toBe('live');
      const row = report.rows.find(
        (x) => x.caseId === r.caseId && x.model === r.model && x.run === r.run,
      );
      expect(row?.output.ndjson).toBe(r.ndjson);
      expect({ outcome: row?.outcome, problems: row?.problems }).toEqual(r.recorded);
    }
  });
});
