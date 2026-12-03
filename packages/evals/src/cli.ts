// Shared eval CLI behaviour for every suite (shared and per-project): run deterministic cases, write
// timestamp-free results, print the per-dimension scorecard and compare the SHA-256 with a committed baseline.
// `--live` refuses here: deterministic suites never call a model. Live runs go through runLiveSuite (live-cli.ts)
// with an approved plan.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { negativeShare } from './stats.js';
import { resultsHash, summarise, toMarkdown } from './scorecard.js';
import { runCases, type RunContext } from './runner.js';
import type { EvalCase } from './case.js';

export async function runSuite(opts: {
  name: string;
  root: string;
  cases: readonly EvalCase[];
  ctx: RunContext;
  argv: readonly string[];
}): Promise<number> {
  const args = new Set(opts.argv);
  if (args.has('--live')) {
    console.error(
      "Deterministic suites never call a model. Live runs use the project's live script with an approved plan. Nothing was called.",
    );
    return 2;
  }
  const rows = runCases(opts.cases, opts.ctx);
  const hash = await resultsHash(rows);
  mkdirSync(join(opts.root, 'results'), { recursive: true });
  writeFileSync(
    join(opts.root, 'results', 'deterministic.json'),
    JSON.stringify({ hash, rows }, null, 2) + '\n',
  );
  writeFileSync(
    join(opts.root, 'results', 'deterministic.md'),
    toMarkdown(rows, { title: `${opts.name}: deterministic evals` }),
  );
  for (const s of summarise(rows))
    console.log(`${s.dimension.padEnd(12)} ${s.mode.padEnd(13)} ${s.passed}/${s.total}`);
  console.log(
    `${opts.name}: cases ${rows.length} · negatives ${(negativeShare(opts.cases) * 100).toFixed(0)}% · sha256 ${hash}`,
  );
  const failed = rows.filter((r) => !r.pass);
  for (const r of failed)
    console.error(`FAIL ${r.caseId}: expected ${r.expected}, observed ${r.observed}`);

  const baselineFile = join(opts.root, 'baseline.json');
  if (args.has('--update-baseline')) {
    writeFileSync(baselineFile, JSON.stringify({ hash, cases: rows.length }, null, 2) + '\n');
    console.log('baseline updated');
  } else {
    const base = existsSync(baselineFile)
      ? (JSON.parse(readFileSync(baselineFile, 'utf8')) as { hash: string })
      : null;
    if (!base) {
      console.error(
        'No baseline.json. Review results/deterministic.md, then run with --update-baseline.',
      );
      return 1;
    }
    if (base.hash !== hash) {
      console.error(
        `Results changed: baseline ${base.hash}, now ${hash}. Review results/deterministic.md, then --update-baseline.`,
      );
      return 1;
    }
    console.log('baseline: identical');
  }
  return failed.length ? 1 : 0;
}
