// Shared deterministic eval suite ($0, no keys). See src/cli.ts for flags (--update-baseline, --live refuses).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRuntime } from '@portfolio/genui';
import { runSuite, type EvalCase } from '../src/index.js';

const root = join(import.meta.dirname, '..');
const files = readdirSync(join(root, 'cases'), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith('.json'))
  .map((f) => join(f.parentPath, f.name))
  .sort();
const cases = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as EvalCase[]);
process.exit(
  await runSuite({
    name: 'shared',
    root,
    cases,
    ctx: { registry: createRuntime().registry },
    argv: process.argv.slice(2),
  }),
);
