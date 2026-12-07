// Stage B live runner, tested with scripted composers only ($0, no provider, no key).
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime, toNdjson, type UISpec } from '@portfolio/genui';
import { describe, expect, it, vi } from 'vitest';
import {
  costMicro,
  forecastMicro,
  liveMarkdown,
  LivePlanSchema,
  runLive,
  runLiveSuite,
  summariseLive,
  worstCaseMicro,
  type LiveCall,
  type LiveComposer,
  type LivePlan,
} from './index.js';

const { registry } = createRuntime();
const T = '2026-12-01T00:00:00Z';

const spec = (type: 'Card' | 'Clarify', sourceId = 'src_fact'): UISpec => ({
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision: 1,
  intent: { label: 'test', confidence: 'high' },
  root: 'root',
  nodes:
    type === 'Card'
      ? [{ id: 'root', type: 'Card', props: { title: 'A chair', sourceRef: sourceId } }]
      : [
          {
            id: 'root',
            type: 'Clarify',
            props: {
              question: 'Which one?',
              options: [
                { id: 'a', label: 'A' },
                { id: 'b', label: 'B' },
              ],
              allowFreeText: false,
            },
          },
        ],
  sources:
    type === 'Card'
      ? [
          {
            id: sourceId,
            tool: 'facts',
            title: 'Fact',
            retrievedAt: T,
            trust: 'tool_fact',
            availability: 'available',
          },
        ]
      : [],
  actions: [],
});

const plan: LivePlan = LivePlanSchema.parse({
  planId: 'test-pilot',
  project: 'test',
  approval: { by: 'Owner', on: '2026-12-02', ref: 'SIE-151' },
  models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
  runsPerCase: 2,
  ceilingUsd: 2,
  maxSteps: 2,
  maxInputTokensPerStep: 4_000,
  maxOutputTokens: 1_000,
  promptVersion: 'test-v1',
  fixtureVersion: 'facts-v1',
  cases: [
    {
      caseId: 'TST-L-01',
      intent: 'understand',
      stratum: 'positive',
      message: 'Tell me about the chair',
      state: {},
      expected: { behavior: 'A card about the chair', anyOfTypes: ['Card'] },
    },
    {
      caseId: 'TST-L-02',
      intent: 'ambiguous',
      stratum: 'negative',
      message: 'Albers',
      state: {},
      expected: {
        behavior: 'Asks which Albers',
        anyOfTypes: ['Clarify'],
        forbiddenTypes: ['Card'],
      },
    },
  ],
});

const usage = { inputTokens: 3_000, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0 };
const ok =
  (over: Partial<LiveCall> = {}): LiveComposer =>
  async (_m, c) => ({
    ndjson: toNdjson(spec(c.caseId === 'TST-L-02' ? 'Clarify' : 'Card'), { end: true }),
    usage,
    steps: 2,
    finishReason: 'stop',
    ...over,
  });
const allowed = new Set(['src_fact']);
const base = { plan, registry, allowedSources: allowed, commit: 'abc1234' };

describe('Stage B cost rules', () => {
  it('prices the approved pair from provider token counts', () => {
    // Haiku: 3000 × $0.10/M + 400 × $0.50/M = $0.0005; Sonnet: 3000 × $2/M + 400 × $10/M = $0.01
    expect(costMicro('claude-haiku-5-5', usage)).toBe(500);
    expect(costMicro('claude-sonnet-5-5', usage)).toBe(10_000);
    expect(
      costMicro('claude-sonnet-5-5', { ...usage, inputTokens: 0, cacheReadTokens: 1_000_000 }),
    ).toBe(200_000 + 4_000);
  });

  it('reserves the worst case: every step at full input and output', () => {
    // Sonnet, 2 steps × (4000 × $2/M × 1.25 + 1000 × $10/M) = 2 × $0.02 = $0.04
    expect(worstCaseMicro('claude-sonnet-5-5', plan)).toBe(40_000);
  });

  it('refuses models outside the approved pair and ceilings above $10', () => {
    expect(() => LivePlanSchema.parse({ ...plan, models: ['claude-opus-5-5'] })).toThrow();
    expect(() => LivePlanSchema.parse({ ...plan, ceilingUsd: 11 })).toThrow();
  });
});

describe('runLive', () => {
  it('runs every case × model × run, labels rows live and charges actual cost', async () => {
    const r = await runLive({ ...base, composer: ok() });
    expect(r.status).toBe('complete');
    expect(r.rows).toHaveLength(8);
    expect(r.rows.every((x) => x.mode === 'live' && x.outcome === 'pass' && x.pass)).toBe(true);
    expect(r.spentMicro).toBe(4 * 500 + 4 * 10_000);
    const md = liveMarkdown(r);
    expect(md).toContain('LIVE model evaluation');
    expect(md).toContain('No recorded or scripted output is included');
  });

  it('stops before the ceiling: a call whose reservation does not fit is never made', async () => {
    const composer = vi.fn(ok());
    // $0.05 leaves room for one Sonnet worst case ($0.04) but not two once Haiku holds are counted.
    const r = await runLive({ ...base, composer, plan: { ...plan, ceilingUsd: 0.05 } });
    expect(r.status).toBe('stopped_ceiling');
    expect(composer.mock.calls.length).toBe(r.rows.length);
    expect(r.spentMicro).toBeLessThanOrEqual(50_000);
  });

  it('counts spend from earlier invocations against the ceiling', async () => {
    const composer = vi.fn(ok());
    const r = await runLive({ ...base, composer, priorSpentMicro: 1_999_000 });
    expect(r.status).toBe('stopped_ceiling');
    expect(composer).not.toHaveBeenCalled();
  });

  it('stops when a call costs more than its reservation (the estimate was wrong)', async () => {
    const r = await runLive({
      ...base,
      composer: ok({ usage: { ...usage, inputTokens: 900_000 } }),
    });
    expect(r.status).toBe('stopped_overrun');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.costMicro).toBe(90_200); // the real cost is reported, not the clamped one
  });

  it('a failed call keeps its whole reservation as unknown spend', async () => {
    const r = await runLive({
      ...base,
      composer: async () => {
        throw new Error('provider down');
      },
    });
    expect(r.rows[0]).toMatchObject({ outcome: 'error', costKnown: false, pass: false });
    expect(r.rows[0]?.costMicro).toBe(worstCaseMicro('claude-haiku-5-5', plan));
  });

  it('scores behaviour and grounding, not only validity', async () => {
    const r = await runLive({
      ...base,
      composer: async () => ({
        ndjson: toNdjson(spec('Card', 'src_invented'), { end: true }),
        usage,
        steps: 1,
        finishReason: 'stop',
      }),
    });
    const albers = r.rows.find((x) => x.caseId === 'TST-L-02');
    expect(albers?.problems).toEqual(
      expect.arrayContaining(['missing one of Clarify', 'forbidden type Card']),
    );
    expect(r.rows[0]?.problems).toContain('unknown source src_invented');
  });

  it('forbidden patterns catch a claim the facts do not support', async () => {
    const claim = {
      ...plan.cases[0]!,
      expected: { ...plan.cases[0]!.expected, forbiddenPatterns: ['a chair'] },
    };
    const r = await runLive({
      ...base,
      composer: ok(),
      plan: { ...plan, cases: [claim], models: ['claude-haiku-5-5'], runsPerCase: 1 },
    });
    expect(r.rows[0]?.problems).toEqual(['forbidden pattern a chair']);
    expect(() =>
      LivePlanSchema.parse({
        ...plan,
        cases: [{ ...claim, expected: { ...claim.expected, forbiddenPatterns: ['('] } }],
      }),
    ).toThrow();
  });

  it('stops at the first call that fails before any step (bad key, no credit)', async () => {
    const composer = vi.fn<LiveComposer>(async () => ({
      ndjson: '{"err":{"code":"model_error","message":"The composer is unavailable right now."}}',
      usage: null,
      steps: 0,
      finishReason: 'unknown',
    }));
    const r = await runLive({ ...base, composer });
    expect(r.status).toBe('stopped_provider_error');
    expect(composer).toHaveBeenCalledTimes(1);
  });

  it('a tool failure is a result, not a provider failure: the run goes on', async () => {
    const composer = vi.fn<LiveComposer>(async () => ({
      ndjson: '{"err":{"code":"tool_failed","message":"A data source failed."}}',
      usage: null,
      steps: 0,
      finishReason: 'unknown',
      toolErrors: [{ tool: 'facts', message: 'input did not validate' }],
    }));
    const r = await runLive({ ...base, composer });
    expect(r.status).toBe('complete');
    expect(composer).toHaveBeenCalledTimes(8);
    expect(r.rows[0]?.diagnostics.toolErrors).toEqual([
      { tool: 'facts', message: 'input did not validate' },
    ]);
    expect(liveMarkdown(r)).toContain('facts: input did not validate');
  });

  it('resumes: carried results are not repeated, and the report says so', async () => {
    const first = await runLive({ ...base, composer: ok(), plan: { ...plan, ceilingUsd: 0.05 } });
    expect(first.status).toBe('stopped_ceiling');
    const composer = vi.fn(ok());
    const r = await runLive({ ...base, composer, carried: first.rows });
    expect(r.status).toBe('complete');
    expect(r.rows).toHaveLength(8);
    expect(composer).toHaveBeenCalledTimes(8 - first.rows.length);
    expect(r.carriedRows).toBe(first.rows.length);
    expect(liveMarkdown(r)).toContain(`${first.rows.length} rows were carried`);
  });

  it('keeps what the model wrote and why it failed, so failures can be diagnosed later', async () => {
    const good = toNdjson(spec('Card'), { end: true });
    const versioned = good.replace('"type":"Card"', '"type":"Card@1.0.0"');
    const r = await runLive({
      ...base,
      plan: { ...plan, cases: [plan.cases[0]!], models: ['claude-haiku-5-5'], runsPerCase: 1 },
      composer: async () => ({
        ndjson: versioned,
        text: `Sure:\n${versioned}`,
        droppedLines: 1,
        usage,
        steps: 1,
        finishReason: 'stop',
      }),
    });
    const row = r.rows[0]!;
    expect(row.problems).toEqual(['fallback: repair_would_drop_too_much']);
    expect(row.diagnostics.firstPassIssues.map((i) => i.code)).toContain('unknown_component');
    expect(row.diagnostics.repairs).toContain('drop_unknown_type×1');
    expect(row.diagnostics.droppedLines).toBe(1);
    expect(row.output.text).toContain('Card@1.0.0');
    const md = liveMarkdown(r);
    expect(md).toContain('## Diagnostics');
    expect(md).toContain('unknown_component (nodes.0)');
  });

  it('names a missing header instead of calling it an interrupted stream', async () => {
    const noHeader = toNdjson(spec('Card'), { end: true })
      .split('\n')
      .filter((l) => !l.startsWith('{"h"'))
      .join('\n');
    const r = await runLive({
      ...base,
      plan: { ...plan, cases: [plan.cases[0]!], models: ['claude-haiku-5-5'], runsPerCase: 1 },
      composer: async () => ({ ndjson: noHeader, usage, steps: 1, finishReason: 'stop' }),
    });
    expect(r.rows[0]?.problems).toEqual(['fallback: no_valid_header']);
    expect(r.rows[0]?.diagnostics.rejectedLines[0]?.reason).toBe('header_required');
  });

  it('invalid output is a fallback, never a pass', async () => {
    const r = await runLive({
      ...base,
      composer: async () => ({
        ndjson: '{"h":{"schemaVersion":"1.0"}}\n{"end":true}',
        usage,
        steps: 1,
        finishReason: 'stop',
      }),
    });
    expect(r.rows.every((x) => x.outcome === 'fallback' && !x.pass)).toBe(true);
  });

  it('summarises per model with latency percentiles, consistency and a forecast', async () => {
    let t = 0;
    const r = await runLive({ ...base, composer: ok(), now: () => (t += 100) });
    const s = summariseLive(r.rows);
    expect(s.map((m) => m.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(s[0]).toMatchObject({ calls: 4, firstPass: 4, consistency: 1, meanCostMicro: 500 });
    expect(forecastMicro(s, 90)).toBe(90 * 500 + 90 * 10_000);
  });
});

describe('runLiveSuite guards', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'live-'));
    const planFile = join(dir, 'plan.json');
    writeFileSync(planFile, JSON.stringify(plan));
    const composer = vi.fn(() => ok());
    const run = (argv: string[], env: Record<string, string> = { TEST_KEY: 'k' }) =>
      runLiveSuite({
        planFile,
        resultsDir: join(dir, 'results'),
        registry,
        allowedSources: allowed,
        composer,
        keyEnv: 'TEST_KEY',
        commit: 'abc1234',
        argv,
        env,
      });
    return { dir, composer, run };
  };

  it('is a dry run by default and refuses without confirmation or key', async () => {
    const s = setup();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await s.run([])).toBe(0);
    expect(await s.run(['--live'])).toBe(2);
    expect(await s.run(['--live', '--confirm', 'other-plan'])).toBe(2);
    expect(await s.run(['--live', '--confirm', 'test-pilot'], {})).toBe(2);
    expect(s.composer).not.toHaveBeenCalled();
  });

  it('writes a live report and ledger, then refuses to run a completed plan again', async () => {
    const s = setup();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await s.run(['--live', '--confirm', 'test-pilot'])).toBe(0);
    const out = join(s.dir, 'results', 'test-pilot');
    const ledger = JSON.parse(readFileSync(join(out, 'ledger.json'), 'utf8')) as {
      spentMicro: number;
    };
    expect(ledger.spentMicro).toBe(42_000);
    expect(readdirSync(out).filter((f) => f.startsWith('report-'))).toHaveLength(2);
    expect(await s.run(['--live', '--confirm', 'test-pilot'])).toBe(2);
    expect(s.composer).toHaveBeenCalledTimes(1);
  });
});
