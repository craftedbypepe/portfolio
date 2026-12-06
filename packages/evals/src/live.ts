// Stage B live-model evaluation (SIE-151). Every call reserves its worst-case cost through the SF-12 ledger
// BEFORE it runs, settles at the cost of the tokens the provider reported, and the run stops before the
// approved ceiling. The model call itself is injected (`LiveComposer`), so this file never imports a provider
// and every rule here is tested at $0 with scripted models. Reports are labelled live and only ever hold rows
// from real calls; recorded or scripted output is never written into them.
import {
  settleStream,
  StreamAssembler,
  type Issue,
  type Registry,
  type UISpec,
} from '@portfolio/genui';
import {
  MemoryCostLedger,
  MICRO,
  usdToMicro,
  type CostLayer,
  type CostLedger,
} from '@portfolio/server-core';
import { z } from 'zod';

/**
 * USD per million tokens for the approved pair only (owner approval 2026-12-02, prices checked that day).
 * A model outside this table cannot be planned, so it can never be called.
 */
export const LIVE_PRICES = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
} as const;
export type LiveModel = keyof typeof LIVE_PRICES;
const CACHE_READ = 0.1;
const CACHE_WRITE = 1.25;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** Cost of one call from the provider's token counts, in integer micro-dollars (rounded up). */
export function costMicro(model: LiveModel, u: TokenUsage): number {
  const p = LIVE_PRICES[model];
  const usd =
    (u.inputTokens * p.input +
      u.cacheReadTokens * p.input * CACHE_READ +
      u.cacheWriteTokens * p.input * CACHE_WRITE +
      u.outputTokens * p.output) /
    1_000_000;
  return Math.ceil(usd * MICRO);
}

/** The most one call may cost under the plan's limits: every step at full input (priced as a cache write) and output. */
export function worstCaseMicro(
  model: LiveModel,
  limits: Pick<LivePlan, 'maxSteps' | 'maxInputTokensPerStep' | 'maxOutputTokens'>,
): number {
  const p = LIVE_PRICES[model];
  const perStep =
    limits.maxInputTokensPerStep * p.input * CACHE_WRITE + limits.maxOutputTokens * p.output;
  return Math.ceil(((limits.maxSteps * perStep) / 1_000_000) * MICRO);
}

export const LiveCaseSchema = z.strictObject({
  caseId: z.string().regex(/^[A-Z]{2,5}-L-\d{2}$/),
  intent: z.string().min(2).max(40),
  stratum: z.enum(['positive', 'negative']),
  /** What the composer receives: the user message and the session state at that point. */
  message: z.string().min(1).max(500),
  state: z.record(z.string(), z.unknown()),
  expected: z.strictObject({
    behavior: z.string().min(3).max(300),
    /** At least one node of one of these types must be on the settled surface. */
    anyOfTypes: z.array(z.string()).min(1),
    forbiddenTypes: z.array(z.string()).default([]),
    /**
     * Regular expressions (case-insensitive) that must not match the nodes' props as JSON, e.g. one relation
     * object naming both people and marked documented when no documented link exists.
     */
    forbiddenPatterns: z
      .array(
        z.string().refine((p) => {
          try {
            new RegExp(p, 'i');
            return true;
          } catch {
            return false;
          }
        }, 'invalid regular expression'),
      )
      .default([]),
  }),
});
export type LiveCase = z.infer<typeof LiveCaseSchema>;

export const LivePlanSchema = z.strictObject({
  planId: z.string().regex(/^[a-z0-9-]{3,60}$/),
  project: z.string().min(2).max(40),
  approval: z.strictObject({
    by: z.string().min(2),
    on: z.iso.date(),
    /** Where the approval is recorded, e.g. the Linear issue. */
    ref: z.string().min(2),
  }),
  models: z.array(z.enum(Object.keys(LIVE_PRICES) as [LiveModel, ...LiveModel[]])).min(1),
  runsPerCase: z.number().int().min(1).max(5),
  /** Hard ceiling for the whole plan, across every invocation. */
  ceilingUsd: z.number().positive().max(10),
  maxSteps: z.number().int().min(1).max(4),
  maxInputTokensPerStep: z.number().int().min(1_000).max(50_000),
  maxOutputTokens: z.number().int().min(100).max(8_000),
  timeoutMs: z.number().int().min(5_000).max(300_000).default(120_000),
  promptVersion: z.string().min(3).max(80),
  /** Version of the facts the tools serve (e.g. a hash), so results can be tied to the data. */
  fixtureVersion: z.string().min(3).max(80),
  cases: z.array(LiveCaseSchema).min(1).max(10),
});
export type LivePlan = z.infer<typeof LivePlanSchema>;

export interface LiveCall {
  /** NDJSON units as the server framed them (end/err included). */
  ndjson: string;
  /** Null when the provider never reported usage (the call failed before finishing). */
  usage: TokenUsage | null;
  steps: number;
  finishReason: string;
  /** Everything the model wrote as text, including lines the framing dropped. For diagnosis only. */
  text?: string;
  /** How many of those lines the framing dropped (prose, fences, multi-line JSON). */
  droppedLines?: number;
  /** Tool failures, with the tool's message (e.g. the input the model sent did not validate). */
  toolErrors?: { tool: string; message: string }[];
}
export type LiveComposer = (
  model: LiveModel,
  c: LiveCase,
  signal: AbortSignal,
) => Promise<LiveCall>;

export interface LiveRow {
  caseId: string;
  model: LiveModel;
  run: number;
  mode: 'live';
  stratum: LiveCase['stratum'];
  /** genui settle outcome: pass = valid first time, repair = valid after bounded repair, fallback = rejected. */
  outcome: 'pass' | 'repair' | 'fallback' | 'error';
  repairs: number;
  /** Behaviour check against the case's expectation, on top of validity. */
  pass: boolean;
  problems: string[];
  latencyMs: number;
  steps: number;
  finishReason: string;
  usage: TokenUsage | null;
  /** Actual cost from usage; for a failed call with no usage, the full reservation (held, unknown). */
  costMicro: number;
  costKnown: boolean;
  reservedMicro: number;
  /** Why the output failed or needed repair, so a failure can be diagnosed without another call. */
  diagnostics: LiveDiagnostics;
  /** What the model wrote, and what reached the validator after framing. */
  output: { text: string; ndjson: string };
}

export interface LiveDiagnostics {
  /** Lines the stream assembler rejected, with the reason (first 20). */
  rejectedLines: { line: number; reason: string }[];
  /** Validator issues on the assembled document before repair (first 20). */
  firstPassIssues: Issue[];
  /** Repairs applied, in order. */
  repairs: string[];
  /** Lines the model wrote that the server framing dropped (prose, fences, multi-line JSON). */
  droppedLines: number;
  toolErrors: { tool: string; message: string }[];
}

/**
 * complete: every planned call ran. stopped_ceiling: the next reservation did not fit. stopped_overrun: a call
 * cost more than its reservation. stopped_provider_error: the provider failed before any step (bad key, no
 * credit, outage), so further calls would fail the same way.
 */
export type LiveStatus =
  'complete' | 'stopped_ceiling' | 'stopped_overrun' | 'stopped_provider_error';

const MAX_OUTPUT_CHARS = 40_000;
const clip = (s: string) =>
  s.length > MAX_OUTPUT_CHARS ? `${s.slice(0, MAX_OUTPUT_CHARS)}\n[clipped]` : s;

export interface LiveReport {
  mode: 'live';
  planId: string;
  project: string;
  approval: LivePlan['approval'];
  promptVersion: string;
  fixtureVersion: string;
  commit: string;
  startedAt: string;
  finishedAt: string;
  status: LiveStatus;
  ceilingMicro: number;
  /** Spent by earlier invocations of the same plan, carried in from the ledger file. */
  priorSpentMicro: number;
  spentMicro: number;
  plannedCalls: number;
  /** Rows carried from earlier invocations of the same plan (already paid for, not repeated). */
  carriedRows: number;
  rows: LiveRow[];
}

/** Key of one planned call, used to carry results across invocations of the same plan. */
export const callKey = (r: Pick<LiveRow, 'caseId' | 'model' | 'run'>) =>
  `${r.caseId}:${r.model}:${r.run}`;

const errCode = (ndjson: string): string | undefined => {
  const last = ndjson.trim().split('\n').pop() ?? '';
  try {
    return (JSON.parse(last) as { err?: { code?: string } }).err?.code;
  } catch {
    return undefined;
  }
};

/** The provider failed before any step: no usage, no step, and a model error (not a tool or length stop). */
export const providerFailed = (c: Pick<LiveCall, 'usage' | 'steps' | 'ndjson'>): boolean =>
  c.usage === null && c.steps === 0 && (c.ndjson === '' || errCode(c.ndjson) === 'model_error');

const percentile = (xs: readonly number[], p: number) => {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
};

/** Scores one framed stream: validity through the real settle path, then the case's behaviour checks. */
export function scoreLive(
  registry: Registry,
  c: LiveCase,
  ndjson: string,
  allowedSources: ReadonlySet<string>,
): Pick<LiveRow, 'outcome' | 'repairs' | 'pass' | 'problems'> & {
  diagnostics: Omit<LiveDiagnostics, 'droppedLines' | 'toolErrors'>;
} {
  const asm = new StreamAssembler(registry);
  for (const line of ndjson.split('\n').filter((l) => l.trim())) asm.push(line);
  const finished = asm.finish();
  const settled = settleStream(registry, finished, null, { surfaceId: 'main', revision: 1 });
  const diagnostics = {
    rejectedLines: finished.stats.rejected,
    firstPassIssues: settled.firstPassIssues.slice(0, 20),
    repairs: settled.repairs,
  };
  if (settled.outcome === 'fallback') {
    // settle reports a missing or invalid header as "interrupted"; name it so the cause is visible.
    const reason =
      settled.reason === 'interrupted' && !finished.assembled ? 'no_valid_header' : settled.reason;
    return {
      outcome: 'fallback',
      repairs: settled.repairs.length,
      pass: false,
      problems: [`fallback: ${reason ?? 'unknown'}`],
      diagnostics,
    };
  }
  const spec = settled.spec as UISpec;
  const types = new Set(spec.nodes.map((n) => n.type));
  const props = JSON.stringify(spec.nodes.map((n) => n.props));
  const problems = [
    ...(c.expected.anyOfTypes.some((t) => types.has(t))
      ? []
      : [`missing one of ${c.expected.anyOfTypes.join('|')}`]),
    ...c.expected.forbiddenTypes.filter((t) => types.has(t)).map((t) => `forbidden type ${t}`),
    ...c.expected.forbiddenPatterns
      .filter((p) => new RegExp(p, 'i').test(props))
      .map((p) => `forbidden pattern ${p}`),
    // Grounding: a source the tools never served is invented, even if it is well-formed.
    ...spec.sources.filter((s) => !allowedSources.has(s.id)).map((s) => `unknown source ${s.id}`),
  ];
  return {
    outcome: settled.outcome,
    repairs: settled.repairs.length,
    pass: problems.length === 0,
    problems,
    diagnostics,
  };
}

export interface LiveRunOptions {
  plan: LivePlan;
  registry: Registry;
  composer: LiveComposer;
  allowedSources: ReadonlySet<string>;
  commit: string;
  priorSpentMicro?: number;
  ledger?: CostLedger;
  now?: () => number;
  clock?: () => Date;
  onRow?: (row: LiveRow, spentMicro: number) => void;
  /**
   * Rows from earlier invocations of this plan that stand as results. Their calls are not repeated, and they
   * are included in this report (counted in `carriedRows`). Their cost is already in `priorSpentMicro`.
   */
  carried?: readonly LiveRow[];
}

/** Runs every case × model × run in order, one call at a time, inside the plan's ceiling. */
export async function runLive(opts: LiveRunOptions): Promise<LiveReport> {
  const { plan } = opts;
  const now = opts.now ?? (() => performance.now());
  const clock = opts.clock ?? (() => new Date());
  const prior = opts.priorSpentMicro ?? 0;
  const ceilingMicro = usdToMicro(plan.ceilingUsd);
  const ledger = opts.ledger ?? new MemoryCostLedger();
  const layer: CostLayer[] = [
    { key: `cost:eval:${plan.planId}`, limitMicro: ceilingMicro - prior, ttlS: 40 * 86_400 },
  ];
  const startedAt = clock().toISOString();
  const carried = opts.carried ?? [];
  const done = new Set(carried.map(callKey));
  const rows: LiveRow[] = [...carried];
  let spent = 0;
  let status: LiveStatus = 'complete';

  run: for (const c of plan.cases)
    for (const model of plan.models)
      for (let run = 1; run <= plan.runsPerCase; run++) {
        if (done.has(callKey({ caseId: c.caseId, model, run }))) continue;
        const requestId = `${plan.planId}:${c.caseId}:${model}:${run}`;
        const reserved = worstCaseMicro(model, plan);
        const r = await ledger.reserve(requestId, reserved, layer);
        if (!r.ok) {
          status = 'stopped_ceiling';
          break run;
        }
        const t0 = now();
        let call: LiveCall;
        try {
          call = await opts.composer(model, c, AbortSignal.timeout(plan.timeoutMs));
        } catch {
          call = { ndjson: '', usage: null, steps: 0, finishReason: 'error' };
        }
        const latencyMs = Math.round(now() - t0);
        const actual = call.usage ? costMicro(model, call.usage) : null;
        // Unknown cost keeps the whole hold: unknown spend still blocks headroom (SF-12).
        if (actual === null) await ledger.markUnknown(requestId);
        else await ledger.settle(requestId, Math.min(actual, reserved), layer);
        const cost = actual ?? reserved;
        spent += cost;
        const score = call.ndjson
          ? scoreLive(opts.registry, c, call.ndjson, opts.allowedSources)
          : {
              outcome: 'error' as const,
              repairs: 0,
              pass: false,
              problems: ['no output'],
              diagnostics: { rejectedLines: [], firstPassIssues: [], repairs: [] },
            };
        const row: LiveRow = {
          caseId: c.caseId,
          model,
          run,
          mode: 'live',
          stratum: c.stratum,
          ...score,
          latencyMs,
          steps: call.steps,
          finishReason: call.finishReason,
          usage: call.usage,
          costMicro: cost,
          costKnown: actual !== null,
          reservedMicro: reserved,
          diagnostics: {
            ...score.diagnostics,
            droppedLines: call.droppedLines ?? 0,
            toolErrors: call.toolErrors ?? [],
          },
          output: { text: clip(call.text ?? ''), ndjson: clip(call.ndjson) },
        };
        rows.push(row);
        opts.onRow?.(row, prior + spent);
        // The worst-case estimate was wrong: stop and re-plan rather than trust the remaining headroom.
        if (actual !== null && actual > reserved) {
          status = 'stopped_overrun';
          break run;
        }
        // The provider refused (bad key, no credit, outage): the next call would fail the same way. A tool
        // failure is the model's own result (it sent input the tool rejected) and does not stop the run.
        if (providerFailed(call)) {
          status = 'stopped_provider_error';
          break run;
        }
      }

  return {
    mode: 'live',
    planId: plan.planId,
    project: plan.project,
    approval: plan.approval,
    promptVersion: plan.promptVersion,
    fixtureVersion: plan.fixtureVersion,
    commit: opts.commit,
    startedAt,
    finishedAt: clock().toISOString(),
    status,
    ceilingMicro,
    priorSpentMicro: prior,
    spentMicro: spent,
    plannedCalls: plan.cases.length * plan.models.length * plan.runsPerCase,
    carriedRows: carried.length,
    rows,
  };
}

export interface LiveModelSummary {
  model: LiveModel;
  calls: number;
  firstPass: number;
  repaired: number;
  fallback: number;
  errors: number;
  behaviourPass: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  meanInputTokens: number;
  meanOutputTokens: number;
  costMicro: number;
  meanCostMicro: number;
  /** Mean share of runs per case that agree with that case's most common result (1 = fully repeatable). */
  consistency: number;
}

export function summariseLive(rows: readonly LiveRow[]): LiveModelSummary[] {
  const models = [...new Set(rows.map((r) => r.model))];
  return models.map((model) => {
    const rs = rows.filter((r) => r.model === model);
    const known = rs.filter((r) => r.usage);
    const mean = (f: (r: LiveRow) => number, xs: readonly LiveRow[]) =>
      xs.length ? Math.round(xs.reduce((s, r) => s + f(r), 0) / xs.length) : 0;
    const byCase = new Map<string, string[]>();
    for (const r of rs)
      byCase.set(r.caseId, [...(byCase.get(r.caseId) ?? []), `${r.outcome}|${r.pass}`]);
    const agree = [...byCase.values()].map((results) => {
      const counts = new Map<string, number>();
      for (const k of results) counts.set(k, (counts.get(k) ?? 0) + 1);
      return Math.max(...counts.values()) / results.length;
    });
    const cost = rs.reduce((s, r) => s + r.costMicro, 0);
    return {
      model,
      calls: rs.length,
      firstPass: rs.filter((r) => r.outcome === 'pass').length,
      repaired: rs.filter((r) => r.outcome === 'repair').length,
      fallback: rs.filter((r) => r.outcome === 'fallback').length,
      errors: rs.filter((r) => r.outcome === 'error').length,
      behaviourPass: rs.filter((r) => r.pass).length,
      latencyP50Ms: percentile(
        rs.map((r) => r.latencyMs),
        50,
      ),
      latencyP95Ms: percentile(
        rs.map((r) => r.latencyMs),
        95,
      ),
      meanInputTokens: mean((r) => r.usage?.inputTokens ?? 0, known),
      meanOutputTokens: mean((r) => r.usage?.outputTokens ?? 0, known),
      costMicro: cost,
      meanCostMicro: rs.length ? Math.round(cost / rs.length) : 0,
      consistency: agree.length
        ? Math.round((agree.reduce((s, a) => s + a, 0) / agree.length) * 100) / 100
        : 0,
    };
  });
}

/** Forecast for a larger run from measured mean cost per call: calls per model × mean, summed. */
export function forecastMicro(
  summaries: readonly LiveModelSummary[],
  callsPerModel: number,
): number {
  return summaries.reduce((s, m) => s + m.meanCostMicro * callsPerModel, 0);
}

const usd = (micro: number) => `$${(micro / MICRO).toFixed(4)}`;

export function liveMarkdown(report: LiveReport): string {
  const s = summariseLive(report.rows);
  const lines = [
    `# ${report.project}: LIVE model evaluation (${report.planId})`,
    '',
    `**Mode: live.** Every row below is a real model call made on ${report.startedAt.slice(0, 10)}. No recorded or scripted output is included.`,
    '',
    `Approval: ${report.approval.by}, ${report.approval.on} (${report.approval.ref}) · Prompt: \`${report.promptVersion}\` · Fixtures: \`${report.fixtureVersion}\` · Commit: \`${report.commit}\``,
    '',
    `Status: **${report.status}** · Calls: ${report.rows.length} of ${report.plannedCalls} · Spent this run: ${usd(report.spentMicro)} · Spent before: ${usd(report.priorSpentMicro)} · Ceiling: ${usd(report.ceilingMicro)}`,
    ...(report.carriedRows
      ? [
          '',
          `${report.carriedRows} rows were carried from an earlier invocation of this plan (already paid for, not repeated). They are live calls too.`,
        ]
      : []),
    '',
    '| Model | Calls | First-pass valid | Repaired | Fallback | Errors | Behaviour pass | p50 ms | p95 ms | Mean in tok | Mean out tok | Cost | Mean/call | Consistency |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...s.map(
      (m) =>
        `| ${m.model} | ${m.calls} | ${m.firstPass} | ${m.repaired} | ${m.fallback} | ${m.errors} | ${m.behaviourPass} | ${m.latencyP50Ms} | ${m.latencyP95Ms} | ${m.meanInputTokens} | ${m.meanOutputTokens} | ${usd(m.costMicro)} | ${usd(m.meanCostMicro)} | ${m.consistency} |`,
    ),
    '',
    'Consistency: mean share of runs per case that agree with the case’s most common result. With 3 runs per case this shows trends only; κ is not a gate below 30 cases per task.',
    '',
    '| Case | Model | Run | Outcome | Behaviour | Problems | ms | In tok | Out tok | Cost |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...report.rows.map(
      (r) =>
        `| ${r.caseId} | ${r.model} | ${r.run} | ${r.outcome} | ${r.pass ? 'pass' : '**fail**'} | ${r.problems.join('; ').replace(/\|/g, '/') || '–'} | ${r.latencyMs} | ${r.usage?.inputTokens ?? '?'} | ${r.usage?.outputTokens ?? '?'} | ${usd(r.costMicro)}${r.costKnown ? '' : ' (unknown, held)'} |`,
    ),
    ...diagnosticsMarkdown(report.rows),
  ];
  return lines.join('\n') + '\n';
}

const tally = (xs: readonly string[]) => {
  const counts = new Map<string, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(', ');
};

/** Why each failed or repaired call went wrong. The model's full output is in the JSON report. */
function diagnosticsMarkdown(rows: readonly LiveRow[]): string[] {
  const flagged = rows.filter((r) => r.outcome !== 'pass' || !r.pass);
  if (!flagged.length) return [];
  return [
    '',
    '## Diagnostics',
    '',
    'Rows that fell back, needed repair or failed a behaviour check. The full model output for every row is in the JSON report (`output.text`).',
    '',
    '| Case | Model | Run | Dropped lines | Rejected lines | First-pass issues | Repairs | Tool errors |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...flagged.map((r) => {
      const d = r.diagnostics;
      const cell = (s: string) => s.replace(/\|/g, '/') || '–';
      return `| ${r.caseId} | ${r.model} | ${r.run} | ${d.droppedLines} | ${cell(tally(d.rejectedLines.map((x) => x.reason)))} | ${cell(tally(d.firstPassIssues.map((i) => `${i.code} (${i.path})`)))} | ${cell(tally(d.repairs))} | ${cell((d.toolErrors ?? []).map((e) => `${e.tool}: ${e.message.slice(0, 160)}`).join('; '))} |`;
    }),
  ];
}
