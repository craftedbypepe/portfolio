// Shared CLI for Stage B live runs (SIE-151). Without --live it is a dry run: it prints the plan, the worst case
// per call and in total, and makes no call. A live run needs --live, --confirm <planId> and a provider key in
// the owner's own environment. Spend is kept in a ledger file next to the report, so the ceiling holds across
// restarts; a finished plan refuses to run again.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MICRO } from '@portfolio/server-core';
import type { Registry } from '@portfolio/genui';
import {
  callKey,
  forecastMicro,
  liveMarkdown,
  providerFailed,
  LivePlanSchema,
  runLive,
  summariseLive,
  worstCaseMicro,
  type LiveComposer,
  type LivePlan,
  type LiveReport,
  type LiveRow,
} from './live.js';

const usd = (micro: number) => `$${(micro / MICRO).toFixed(4)}`;

interface Ledger {
  planId: string;
  spentMicro: number;
  runs: { startedAt: string; status: string; calls: number; spentMicro: number }[];
}

export async function runLiveSuite(opts: {
  planFile: string;
  /** Results go to <resultsDir>/<planId>/. */
  resultsDir: string;
  registry: Registry;
  allowedSources: ReadonlySet<string>;
  /** Builds the real composer. Called only after every guard has passed. */
  composer: (plan: LivePlan) => LiveComposer;
  /** Name of the env var that must hold the provider key (checked for presence, never printed). */
  keyEnv: string;
  commit: string;
  argv: readonly string[];
  env?: Record<string, string | undefined>;
  /** Calls per model in the follow-up run, for the forecast line (e.g. 6 projects × 5 cases × 3 runs = 90). */
  forecastCallsPerModel?: number;
}): Promise<number> {
  const env = opts.env ?? process.env;
  const plan = LivePlanSchema.parse(JSON.parse(readFileSync(opts.planFile, 'utf8')));
  const dir = join(opts.resultsDir, plan.planId);
  const ledgerFile = join(dir, 'ledger.json');
  const ledger: Ledger = existsSync(ledgerFile)
    ? (JSON.parse(readFileSync(ledgerFile, 'utf8')) as Ledger)
    : { planId: plan.planId, spentMicro: 0, runs: [] };
  const calls = plan.cases.length * plan.models.length * plan.runsPerCase;
  const worst = plan.models.reduce(
    (s, m) => s + worstCaseMicro(m, plan) * plan.cases.length * plan.runsPerCase,
    0,
  );
  const ceiling = Math.round(plan.ceilingUsd * MICRO);

  console.log(
    `Plan ${plan.planId} (${plan.project}), approved by ${plan.approval.by} on ${plan.approval.on} (${plan.approval.ref})`,
  );
  console.log(
    `Models ${plan.models.join(', ')} · ${plan.cases.length} cases × ${plan.runsPerCase} runs = ${calls} calls`,
  );
  for (const m of plan.models)
    console.log(`  worst case per call, ${m}: ${usd(worstCaseMicro(m, plan))}`);
  console.log(
    `Worst case for every call: ${usd(worst)} · ceiling ${usd(ceiling)} · spent so far ${usd(ledger.spentMicro)}`,
  );
  console.log(
    'The run reserves each call before making it and stops before the ceiling, so it can end early.',
  );

  const args = [...opts.argv];
  if (!args.includes('--live')) {
    console.log('Dry run: no model was called. Add --live --confirm <planId> to run.');
    return 0;
  }
  const confirm = args[args.indexOf('--confirm') + 1];
  if (!args.includes('--confirm') || confirm !== plan.planId) {
    console.error(`Refused: a live run needs --confirm ${plan.planId}. Nothing was called.`);
    return 2;
  }
  if (!env[opts.keyEnv]) {
    console.error(`Refused: ${opts.keyEnv} is not set in this shell. Nothing was called.`);
    return 2;
  }
  if (ledger.runs.some((r) => r.status === 'complete')) {
    console.error(
      `Refused: plan ${plan.planId} already completed. Write a new plan for another run.`,
    );
    return 2;
  }
  if (ledger.spentMicro >= ceiling) {
    console.error('Refused: the ceiling is already spent. Nothing was called.');
    return 2;
  }

  mkdirSync(dir, { recursive: true });
  // Resume: results from the latest report of an unfinished invocation stand and are not repeated. Calls the
  // provider refused (nothing ran) are repeated.
  const latest = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => /^report-.*\.json$/.test(f))
        .sort()
        .pop()
    : undefined;
  const carried: LiveRow[] = latest
    ? (JSON.parse(readFileSync(join(dir, latest), 'utf8')) as LiveReport).rows.filter(
        (r) =>
          r.outcome !== 'error' &&
          !(
            r.output && providerFailed({ usage: r.usage, steps: r.steps, ndjson: r.output.ndjson })
          ),
      )
    : [];
  if (carried.length)
    console.log(
      `Resuming: ${carried.length} earlier results stand (${[...new Set(carried.map(callKey))].length} calls); the rest run now.`,
    );
  const report = await runLive({
    plan,
    registry: opts.registry,
    composer: opts.composer(plan),
    allowedSources: opts.allowedSources,
    commit: opts.commit,
    priorSpentMicro: ledger.spentMicro,
    carried,
    onRow: (r, total) => {
      // The ledger is written after every call, so a crash never loses spend.
      writeFileSync(ledgerFile, JSON.stringify({ ...ledger, spentMicro: total }, null, 2) + '\n');
      console.log(
        `${r.caseId} ${r.model} #${r.run}: ${r.outcome}${r.pass ? '' : ' (behaviour fail)'} · ${r.latencyMs} ms · ${usd(r.costMicro)} · total ${usd(total)}`,
      );
    },
  });
  ledger.spentMicro += report.spentMicro;
  ledger.runs.push({
    startedAt: report.startedAt,
    status: report.status,
    calls: report.rows.length - report.carriedRows,
    spentMicro: report.spentMicro,
  });
  writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2) + '\n');
  const stamp = report.startedAt.replace(/[:.]/g, '-');
  writeFileSync(join(dir, `report-${stamp}.json`), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(dir, `report-${stamp}.md`), liveMarkdown(report));

  console.log(
    `Status ${report.status} · ${report.rows.length}/${calls} calls · spent ${usd(report.spentMicro)} (plan total ${usd(ledger.spentMicro)})`,
  );
  if (opts.forecastCallsPerModel) {
    const f = forecastMicro(summariseLive(report.rows), opts.forecastCallsPerModel);
    console.log(
      `Forecast for ${opts.forecastCallsPerModel} calls per model at the measured mean: ${usd(f)}`,
    );
  }
  return report.status === 'complete' ? 0 : 1;
}
