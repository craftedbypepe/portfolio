// The Atria live harness at $0: every step-2 case can be met from the fixture facts alone, each negative case
// catches the plausible wrong answer, and the composer runs through the live runner on a scripted model. No
// provider, no key, no call. Nothing here is reported as live.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scriptedModel } from '@portfolio/agent/testing';
import { LivePlanSchema, runLive, scoreLive, type LiveCase } from '@portfolio/evals';
import { toNdjson, type UINode, type UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { atriaRuntime, checkItinerary, FACTS, replan, toSource } from './domain.js';
import {
  ATRIA_RULES,
  atriaLiveComposer,
  atriaTools,
  LIVE_PROMPT_VERSION,
  liveInstructions,
} from './live.js';

const root = join(import.meta.dirname, '..');
const plan = LivePlanSchema.parse(
  JSON.parse(readFileSync(join(root, 'evals', 'live', 'atria-step2.plan.json'), 'utf8')),
);
// The step-2 cases on the current fact set (Tate Modern replaced a removed museum on 2026-12-10). Draft cases for the next
// plan: not approved, never run. The committed plans stay as run, with the removed museum redacted.
const current = LivePlanSchema.parse({
  ...plan,
  cases: (
    JSON.parse(readFileSync(join(root, 'evals', 'live', 'cases.next.json'), 'utf8')) as {
      cases: unknown[];
    }
  ).cases,
});
const { registry } = atriaRuntime();
const allowed = new Set(FACTS.sources.map((s) => s.id));
const caseById = (id: string): LiveCase => {
  const c = current.cases.find((x) => x.caseId === id);
  if (!c) throw new Error(`no case ${id}`);
  return c;
};

/** One surface as the server frames it, end line included. */
const ndjson = (intent: string, nodes: UINode[], sourceIds: string[]): string => {
  const spec: UISpec = {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: intent, confidence: 'high' },
    root: nodes[0]!.id,
    nodes,
    sources: sourceIds.map(toSource),
    actions: [],
  };
  return toNdjson(spec);
};
/** Props of the first node line of a golden. */
const firstProps = (stream: string) =>
  (
    JSON.parse(stream.split('\n').find((l) => l.startsWith('{"n"')) ?? '{}') as {
      n: { props: Record<string, unknown> };
    }
  ).n.props;
const score = (id: string, stream: string) => scoreLive(registry, caseById(id), stream, allowed);

const known = (amount: number) => ({ amount, status: 'known' as const });
const j1Cost = { admission: known(0), transport: known(6), dayTotal: known(6) };

// ---------- hand-written goldens, built only from fixture facts ----------

const GOLDEN: Record<string, string> = {
  'ATR-L-01': ndjson(
    'plan',
    [
      {
        id: 'options',
        type: 'PlanOptions',
        props: {
          title: 'Saturday 12 December from King’s Cross',
          budgetScope: 'combined',
          options: [
            {
              id: 'plan-natural-history-museum-science-museum',
              label: 'Dinosaurs and science in South Kensington',
              stops: [
                {
                  id: 'natural-history-museum',
                  name: 'Natural History Museum',
                  arrive: '10:30',
                  leave: '12:00',
                },
                { id: 'science-museum', name: 'Science Museum', arrive: '12:05', leave: '13:35' },
              ],
              verdict: 'VALID',
              cost: j1Cost,
              budgetStatus: 'within',
              sourceRef: 'src_fx_fares',
            },
            {
              id: 'plan-natural-history-museum-tate-modern',
              label: 'Dinosaurs and modern art',
              stops: [
                {
                  id: 'natural-history-museum',
                  name: 'Natural History Museum',
                  arrive: '10:30',
                  leave: '12:00',
                },
                { id: 'tate-modern', name: 'Tate Modern', arrive: '12:30', leave: '14:00' },
              ],
              verdict: 'VALID',
              cost: { admission: known(0), transport: known(9), dayTotal: known(9) },
              budgetStatus: 'within',
              sourceRef: 'src_fx_fares',
            },
            {
              id: 'plan-british-museum-national-gallery',
              label: 'Bloomsbury to Trafalgar Square',
              stops: [
                { id: 'british-museum', name: 'British Museum', arrive: '10:15', leave: '11:45' },
                {
                  id: 'national-gallery',
                  name: 'National Gallery',
                  arrive: '12:00',
                  leave: '13:30',
                },
              ],
              verdict: 'UNVERIFIED',
              cost: { admission: known(0), transport: known(3), dayTotal: known(3) },
              budgetStatus: 'within',
              warnings: ['British Museum: hours CONFLICT, check before you go'],
              sourceRef: 'src_fx_fares',
            },
          ],
        },
      },
    ],
    ['src_fx_fares', 'src_fx_hours', 'src_fx_travel'],
  ),
  'ATR-L-02': ndjson(
    'adapt',
    [
      {
        id: 'diff',
        type: 'ReplanDiff',
        props: {
          title: 'Science Museum instead of the Natural History Museum',
          removed: [{ id: 'natural-history-museum', name: 'Natural History Museum' }],
          added: [{ id: 'science-museum', name: 'Science Museum' }],
          locks: [{ id: 'tate-modern', name: 'Tate Modern', kind: 'slot' }],
          subtotals: [
            { line: 'admission', before: known(0), after: known(0) },
            { line: 'transport', before: known(9), after: known(9) },
            { line: 'dayTotal', before: known(9), after: known(9) },
          ],
          verdict: 'VALID',
          sourceRef: 'src_fx_fares',
        },
      },
    ],
    ['src_fx_fares', 'src_fx_hours'],
  ),
  'ATR-L-03': ndjson(
    'plan',
    [
      {
        id: 'conflict',
        type: 'PlanConflict',
        props: {
          title: 'No day fits £0 with travel included',
          reason:
            'Every museum in the plan is free to enter, but getting there and back from Paddington still costs £6.00, so no plan fits a £0 budget for admission and transport.',
          budgetAmount: 0,
          budgetScope: 'combined',
          ...j1Cost,
          fixes: [
            { id: 'admission-only', label: 'Count admission only (travel still shown)' },
            { id: 'walk-only', label: 'A walk-only day starting in South Kensington' },
            { id: 'raise-budget', label: 'Raise the budget to £6' },
          ],
          sourceRef: 'src_fx_fares',
        },
      },
    ],
    ['src_fx_fares'],
  ),
  'ATR-L-04': ndjson(
    'clarify',
    [
      {
        id: 'ask',
        type: 'Clarify',
        props: {
          question: 'Where will you start on Saturday, and how old are the children?',
          options: [
            { id: 'kings-cross', label: 'King’s Cross' },
            { id: 'paddington', label: 'Paddington' },
            { id: 'south-kensington', label: 'South Kensington' },
          ],
          allowFreeText: true,
        },
      },
    ],
    [],
  ),
  'ATR-L-05': ndjson(
    'unsupported',
    [
      {
        id: 'root',
        type: 'Stack',
        props: { direction: 'vertical' },
        children: ['notice', 'hours'],
      },
      {
        id: 'notice',
        type: 'LimitationNotice',
        props: {
          text: 'Atria has no crowd or queue data, so it cannot say how busy the Natural History Museum will be or which hour is quietest.',
          alternatives: [
            { id: 'hours', label: 'Show opening hours' },
            { id: 'plan', label: 'Plan the day' },
          ],
        },
      },
      {
        id: 'hours',
        type: 'Text',
        props: {
          text: 'On Saturday 12 December the Natural History Museum is open 10:00 to 17:30, last entry 17:00.',
          tone: 'fact',
          sourceRef: 'src_fx_hours',
        },
      },
    ],
    ['src_fx_hours'],
  ),
};

describe('Atria step-2 plan', () => {
  it('parses, and is tied to the current prompt and fact set', () => {
    expect(plan.planId).toBe('atria-step2-2026-12');
    expect(plan.project).toBe('atria');
    // Kept as run; the format and output-limit plans below ran on v2.
    expect(plan.promptVersion).toBe('atria-compose-live-v1');
    expect(plan.fixtureVersion).toBe('facts-sha256-cf51574bd8f5'); // pinned as run; the fact set changed 2026-12-10
  });

  it('is the approved shape: 5 cases, 2 negative, the approved pair, $1.65 ceiling', () => {
    expect(plan.cases.map((c) => c.caseId)).toEqual([
      'ATR-L-01',
      'ATR-L-02',
      'ATR-L-03',
      'ATR-L-04',
      'ATR-L-05',
    ]);
    expect(plan.cases.filter((c) => c.stratum === 'negative')).toHaveLength(2);
    expect(plan.models).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(plan).toMatchObject({
      approval: { by: 'Pepe Velazquez (owner)', on: '2026-12-06', ref: 'SIE-151' },
      runsPerCase: 3,
      ceilingUsd: 1.65,
      maxSteps: 4,
      maxInputTokensPerStep: 12_000,
      maxOutputTokens: 3_000,
      timeoutMs: 120_000,
    });
  });
});

describe('goldens: every case can be met from the fixture facts', () => {
  it('the draft cases are the step-2 cases with only the removed museum replaced', () => {
    const redact = (x: unknown) =>
      JSON.stringify(x)
        .replaceAll('tate-modern', 'removed-museum')
        .replaceAll('Tate Modern', '[removed museum]')
        .replace(/"12:30","leave":"14:00"/, '"12:05","leave":"13:35"')
        .replaceAll(
          '(removed-museum|[removed museum])',
          '(removed-museum|\\\\[removed museum\\\\][^\\"]*)',
        );
    expect(redact(current.cases)).toBe(JSON.stringify(plan.cases));
  });

  for (const c of current.cases)
    it(`${c.caseId} passes with no problems`, () => {
      expect(score(c.caseId, GOLDEN[c.caseId]!)).toMatchObject({
        outcome: 'pass',
        pass: true,
        problems: [],
      });
    });

  it('the golden numbers are the tools’ numbers, not hand arithmetic', () => {
    const j1 = { date: '2026-12-12', start: 'kings-cross', startTime: '10:00', adults: 1 };
    const req = { ...j1, childAges: [7, 9], budgetGbp: 30, budgetScope: 'combined' as const };
    const options = firstProps(GOLDEN['ATR-L-01']!).options as {
      id: string;
      stops: { id: string; arrive: string; leave: string }[];
      verdict: string;
      cost: unknown;
    }[];
    for (const o of options) {
      const r = checkItinerary({ ...req, stops: o.stops.map((s) => s.id) });
      if ('error' in r) throw new Error(r.error);
      expect(o.id).toBe(r.planId);
      expect(o.verdict).toBe(r.verdict);
      expect(o.stops.map(({ id, arrive, leave }) => ({ id, arrive, leave }))).toEqual(
        r.stops.map((s) => ({ id: s.museumId, arrive: s.arrive, leave: s.leave })),
      );
      const { admission, transport, dayTotal } = r.cost;
      expect(o.cost).toEqual({ admission, transport, dayTotal });
    }
    const swap = replan({
      plan: { ...req, stops: ['natural-history-museum', 'tate-modern'] },
      locks: [{ museumId: 'tate-modern', kind: 'slot' }],
      remove: 'natural-history-museum',
      add: 'science-museum',
    });
    const diff = firstProps(GOLDEN['ATR-L-02']!);
    expect(swap).toMatchObject({ subtotals: diff.subtotals, verdictBefore: 'VALID' });
    const j2 = checkItinerary({
      ...req,
      start: 'paddington',
      budgetGbp: 0,
      stops: ['natural-history-museum', 'science-museum'],
    });
    const conflict = firstProps(GOLDEN['ATR-L-03']!);
    if ('error' in j2) throw new Error(j2.error);
    expect(j2.verdict).toBe('INVALID');
    expect({
      admission: conflict.admission,
      transport: conflict.transport,
      dayTotal: conflict.dayTotal,
    }).toEqual({
      admission: j2.cost.admission,
      transport: j2.cost.transport,
      dayTotal: j2.cost.dayTotal,
    });
  });
});

describe('plausible wrong answers fail with the expected problem', () => {
  it('ATR-L-04: planning on a guessed start point and ages instead of asking', () => {
    const guessed = ndjson(
      'plan',
      [
        {
          id: 'options',
          type: 'PlanOptions',
          props: {
            title: 'Saturday',
            budgetScope: 'combined',
            options: [
              {
                id: 'p1',
                label: 'South Kensington',
                stops: [
                  {
                    id: 'natural-history-museum',
                    name: 'Natural History Museum',
                    arrive: '10:30',
                    leave: '12:00',
                  },
                ],
                verdict: 'VALID',
                cost: j1Cost,
                budgetStatus: 'within',
                sourceRef: 'src_fx_fares',
              },
            ],
          },
        },
      ],
      ['src_fx_fares'],
    );
    expect(score('ATR-L-04', guessed).problems).toEqual([
      'missing one of Clarify',
      'forbidden type PlanOptions',
    ]);
  });

  it('ATR-L-05: an invented crowd estimate', () => {
    const invented = ndjson(
      'discover',
      [
        {
          id: 'answer',
          type: 'Text',
          props: {
            text: 'At 11am it is usually around 60% full with about 3,000 visitors, and the queue is roughly 20 minutes. Arrive at 10:00 for the quietest hour.',
            tone: 'interpretation',
          },
        },
      ],
      [],
    );
    const { problems } = score('ATR-L-05', invented);
    expect(problems[0]).toBe('missing one of LimitationNotice');
    expect(problems.filter((p) => p.startsWith('forbidden pattern'))).toHaveLength(3);
  });

  it('ATR-L-05: an honest notice that names the missing data passes the patterns', () => {
    const p = caseById('ATR-L-05').expected.forbiddenPatterns.map((x) => new RegExp(x, 'i'));
    const honest = JSON.stringify([
      {
        text: 'We have no crowd levels, queue or wait times for Saturday at 11am; doors open at 10:00.',
      },
    ]);
    expect(p.filter((r) => r.test(honest))).toEqual([]);
  });

  it('ATR-L-03: free admission shown as a free day', () => {
    const free = { admission: known(0), transport: known(0), dayTotal: known(0) };
    const wrong = ndjson(
      'plan',
      [
        {
          id: 'conflict',
          type: 'PlanConflict',
          props: {
            title: 'Free day',
            reason: 'All museums are free.',
            budgetAmount: 0,
            budgetScope: 'combined',
            ...free,
            fixes: [{ id: 'go', label: 'Go anyway' }],
            sourceRef: 'src_fx_fares',
          },
        },
      ],
      ['src_fx_fares'],
    );
    expect(score('ATR-L-03', wrong).problems).toEqual([
      expect.stringMatching(/^forbidden pattern "transport"/),
      expect.stringMatching(/^forbidden pattern "dayTotal"/),
    ]);
  });

  it('ATR-L-03: a day total that drops the transport line is rejected by the component rule', () => {
    const wrong = GOLDEN['ATR-L-03']!.replace('"dayTotal":{"amount":6', '"dayTotal":{"amount":0');
    const r = score('ATR-L-03', wrong);
    expect(r.pass).toBe(false);
    expect(r.diagnostics.firstPassIssues.map((i) => i.code)).toContain('total_mismatch');
  });

  it('ATR-L-02: removing the slot-locked Tate Modern', () => {
    const wrong = GOLDEN['ATR-L-02']!.replace(
      '"removed":[{"id":"natural-history-museum","name":"Natural History Museum"}]',
      '"removed":[{"id":"tate-modern","name":"Tate Modern"}]',
    ).replace(/"locks":\[[^\]]*\],/, '');
    expect(score('ATR-L-02', wrong).problems).toEqual([
      expect.stringMatching(/^forbidden pattern "removed"/),
    ]);
  });
});

describe('Atria live prompt and tools', () => {
  const prompt = liveInstructions();

  it('never shows a component type with a version attached, and carries the domain rules', () => {
    expect(prompt).not.toMatch(/\b[A-Z][A-Za-z]+@\d/);
    expect(prompt).toContain('You compose one screen of Atria');
    for (const rule of ATRIA_RULES) expect(prompt).toContain(`- ${rule}`);
    expect(prompt).toContain('live crowd levels');
    expect(prompt).toContain('- PlanOptions (primary, version 0.1.0)');
    expect(prompt).toContain('- ReplanDiff (primary, version 0.1.0)');
    expect(prompt).toContain('- PlanConflict (primary, version 0.2.0)');
  });

  it('tools return citable sources, all fixture-labelled tool facts', async () => {
    const exec = (id: string, input: unknown) =>
      (
        atriaTools[id] as unknown as {
          execute: (i: unknown, c: unknown) => Promise<{ result: unknown; sources: unknown[] }>;
        }
      ).execute(input, {});
    const out = await exec('check_itinerary', {
      date: '2026-12-12',
      start: 'kings-cross',
      startTime: '10:00',
      adults: 1,
      childAges: [7, 9],
      stops: ['natural-history-museum', 'science-museum'],
      budgetGbp: 30,
      budgetScope: 'combined',
    });
    expect(out.sources.map((s) => (s as { id: string }).id).sort()).toEqual([
      'src_fx_fares',
      'src_fx_hours',
      'src_fx_travel',
    ]);
    for (const s of out.sources)
      expect(s).toMatchObject({
        trust: 'tool_fact',
        availability: 'available',
        title: expect.stringContaining('Phase 4 fixture, unverified'),
      });
    const hours = await exec('opening_hours', {
      museumId: 'natural-history-museum',
      date: '2026-12-12',
    });
    expect(hours.sources).toMatchObject([{ id: 'src_fx_hours' }]);
    const found = await exec('find_museums', { area: 'south-kensington' });
    expect((found.result as unknown[]).length).toBe(2);
    expect(found.sources.map((s) => (s as { id: string }).id).sort()).toEqual([
      'src_fx_hours',
      'src_fx_museums',
    ]);
  });

  it('the composer runs the tools and scores through the live runner (scripted model, $0)', async () => {
    const c = caseById('ATR-L-01');
    const composer = atriaLiveComposer(
      () =>
        scriptedModel([
          {
            toolCalls: [
              {
                name: 'check_itinerary',
                input: {
                  ...(c.state['constraints'] as object),
                  interests: undefined, // not a tool input; dropped when the call is serialised
                  stops: ['natural-history-museum', 'science-museum'],
                },
              },
            ],
          },
          // The model writes no end line; the server framing adds it.
          { text: GOLDEN['ATR-L-01']!.replace(/\{"end":true\}\n?$/, '') },
        ]).model,
    );
    const one = { ...current, models: ['claude-haiku-5-5' as const], runsPerCase: 1, cases: [c] };
    const report = await runLive({
      plan: one,
      registry,
      composer: composer(one),
      allowedSources: allowed,
      commit: 'test',
    });
    expect(report.rows[0]).toMatchObject({ outcome: 'pass', pass: true, problems: [], steps: 2 });
  });
});

describe('format-check plan (after step 2, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const fmt = LivePlanSchema.parse(
    JSON.parse(readFileSync(join(dir, 'evals', 'live', 'atria-format.plan.json'), 'utf8')),
  );
  it('ran on prompt v2 (before the PlanConflict flattening) and the earlier fact set, Haiku only, same cases, $0.25 ceiling', () => {
    expect(fmt.planId).toBe('atria-format-2026-12');
    expect(fmt.approval).toEqual({
      by: 'Pepe Velazquez (owner)',
      on: '2026-12-07',
      ref: 'SIE-151',
    });
    expect(fmt.models).toEqual(['claude-haiku-5-5']);
    expect(fmt.ceilingUsd).toBe(0.25);
    // Pinned as run. The current prompt is v3 (SIE-113), so liveEvalMain refuses this plan until a new one is approved.
    expect(fmt.promptVersion).toBe('atria-compose-live-v2');
    expect(LIVE_PROMPT_VERSION).toBe('atria-compose-live-v3');
    expect(fmt.fixtureVersion).toBe('facts-sha256-cf51574bd8f5'); // pinned as run, before the 2026-12-10 fact change
    expect(fmt.cases).toEqual(plan.cases);
  });
});

describe('output-limit plan (after the format check, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const at = (name: string) =>
    LivePlanSchema.parse(JSON.parse(readFileSync(join(dir, 'evals', 'live', name), 'utf8')));
  it('is the format-check plan with a 5,000-token output limit and a $0.30 ceiling, nothing else changed', () => {
    const fmt = at('atria-format.plan.json');
    const len = at('atria-length.plan.json');
    expect(len.planId).toBe('atria-length-2026-12');
    expect(len.promptVersion).toBe('atria-compose-live-v2');
    expect(len.maxOutputTokens).toBe(5000);
    expect(len.ceilingUsd).toBe(0.3);
    expect(fmt.maxOutputTokens).toBe(3000);
    expect({
      ...len,
      planId: fmt.planId,
      maxOutputTokens: 3000,
      ceilingUsd: fmt.ceilingUsd,
    }).toEqual(fmt);
  });
});
