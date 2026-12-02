// Runs the shared deterministic eval suite ($0, no keys).
//   bun run eval                      run, print the scorecard, compare with the baseline hash (CI)
//   bun scripts/eval.ts --update-baseline   accept the current results as the new baseline
//   bun scripts/eval.ts --live        refused: live-model evaluation (Stage B) is not authorised
// Results contain no timestamps, so the same commit always produces the same SHA-256 (replication, SF-15).
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRuntime } from '@portfolio/genui';
import {
  negativeShare,
  resultsHash,
  runCases,
  summarise,
  toMarkdown,
  type EvalCase,
} from '../src/index.js';

const args = new Set(process.argv.slice(2));
const ROOT = join(import.meta.dirname, '..');

if (args.has('--live')) {
  console.error(
    'Live evaluation is not authorised (Stage B needs owner spend approval). Nothing was called.',
  );
  process.exit(2);
}

const files = readdirSync(join(ROOT, 'cases'), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith('.json'))
  .map((f) => join(f.parentPath, f.name))
  .sort();
const cases = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as EvalCase[]);
const rows = runCases(cases, { registry: createRuntime().registry });
const hash = await resultsHash(rows);

mkdirSync(join(ROOT, 'results'), { recursive: true });
writeFileSync(
  join(ROOT, 'results', 'deterministic.json'),
  JSON.stringify({ hash, rows }, null, 2) + '\n',
);
writeFileSync(
  join(ROOT, 'results', 'deterministic.md'),
  toMarkdown(rows, { title: 'Shared deterministic evals' }),
);

for (const s of summarise(rows))
  console.log(`${s.dimension.padEnd(12)} ${s.mode.padEnd(13)} ${s.passed}/${s.total}`);
console.log(
  `cases ${rows.length} · negatives ${(negativeShare(cases) * 100).toFixed(0)}% · sha256 ${hash}`,
);

const failed = rows.filter((r) => !r.pass);
for (const r of failed)
  console.error(`FAIL ${r.caseId}: expected ${r.expected}, observed ${r.observed}`);

const baselineFile = join(ROOT, 'baseline.json');
if (args.has('--update-baseline')) {
  writeFileSync(baselineFile, JSON.stringify({ hash, cases: rows.length }, null, 2) + '\n');
  console.log('baseline updated');
} else if (args.has('--check-baseline')) {
  const base = existsSync(baselineFile)
    ? (JSON.parse(readFileSync(baselineFile, 'utf8')) as { hash: string })
    : null;
  if (!base) {
    console.error('No baseline.json. Run with --update-baseline after reviewing the results.');
    process.exit(1);
  }
  if (base.hash !== hash) {
    console.error(
      `Results changed: baseline ${base.hash}, now ${hash}. Review results/deterministic.md, then --update-baseline.`,
    );
    process.exit(1);
  }
  console.log('baseline: identical');
}
process.exit(failed.length ? 1 : 0);
