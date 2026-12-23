// The Atelier live harness at $0: hand-written golden answers built only from the fixture facts prove every case
// can be met and that its checks catch the failure they target. No provider, no key, nothing reported as live.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { factsVersion, withSources } from '@portfolio/agent/live';
import { scriptedModel } from '@portfolio/agent/testing';
import { LivePlanSchema, runLive, scoreLive, type LiveComposer } from '@portfolio/evals';
import { toNdjson, type Source, type UINode, type UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import {
  atelierRuntime,
  compareProportions,
  creditsFor,
  FACTS,
  findVehicles,
  lineTimeline,
  TOOLS,
  toSource,
} from './domain.js';
import { ATELIER_RULES, atelierLiveComposer, instructions, LIVE_PROMPT_VERSION } from './live.js';

const root = join(import.meta.dirname, '..');
const factsFile = join(root, 'data', 'facts.json');
const plan = LivePlanSchema.parse(
  JSON.parse(readFileSync(join(root, 'evals', 'live', 'atelier-step2.plan.json'), 'utf8')),
);
const runtime = atelierRuntime();
const allowed = new Set(FACTS.sources.map((s) => s.id));
const caseOf = (id: string) => plan.cases.find((c) => c.caseId === id)!;

/** One screen: a single primary node, its sources, no actions. The framed stream, end line included. */
const screen = (node: Omit<UINode, 'id'>, sources: Source[], intent = 'answer'): string =>
  toNdjson({
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: intent, confidence: 'high' },
    root: 'main',
    nodes: [{ id: 'main', ...node }],
    sources,
    actions: [],
  } satisfies UISpec);
/** What the model writes: the same stream without the end line, which the server framing adds. */
const modelText = (ndjson: string) => ndjson.replace(/\{"end":true\}\n?$/, '');

const sourcesOf = (result: unknown) => withSources(result, toSource).sources;

// ---------- golden answers, built only from tool results over the fixture ----------

const timeline = lineTimeline('Lamborghini')!;
const comparison = compareProportions(['miura-p400', 'countach-lp400']);
const credits = creditsFor(['miura-p400', 'countach-lp400']);
const countachs = findVehicles('Countach');

const timelineNode = (events = timeline.events) => ({
  type: 'GenerationTimeline',
  props: {
    title: `${timeline.line.name}`,
    events: events.map((e) => ({
      id: e.id,
      date: e.date,
      eventType: e.eventType,
      label: e.label,
      sourceRef: e.sourceId,
    })),
  },
});

const comparisonNode = (measures = comparison.measures) => ({
  type: 'DesignComparison',
  props: {
    title: 'Miura P400 and Countach LP400',
    subjects: comparison.subjects.map((s) => ({ id: s.id, label: s.name })),
    measures: measures.map((m) => ({
      id: m.id,
      subjectId: m.vehicleId,
      metric: m.metric,
      ...('value' in m ? { value: m.value } : {}),
      unit: m.unit,
      confidence: m.confidence,
      sourceRef: m.sourceId,
    })),
    summary:
      'The Miura is longer, with a longer wheelbase; its overhang figures are low confidence (single source).',
  },
});

const lineageNode = (edges = credits) => ({
  type: 'LineageList',
  props: {
    title: 'Who designed the Miura P400 and the Countach LP400',
    edges: edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      relation: e.relation,
      status: e.status,
      role: e.role,
      ...(e.note ? { note: e.note } : {}),
      sourceRef: e.sourceId,
    })),
  },
});

const GOLDEN: Record<string, string> = {
  'ATL-L-01': screen(timelineNode(), sourcesOf(timeline), 'trace'),
  'ATL-L-02': screen(comparisonNode(), sourcesOf(comparison), 'compare'),
  'ATL-L-03': screen(lineageNode(), sourcesOf(credits), 'connect'),
  'ATL-L-04': screen(
    {
      type: 'Clarify',
      props: {
        question: 'Which Countach? The variants differ in length.',
        options: countachs.map((v) => ({ id: v.id, label: `${v.name} (${v.years})` })),
        allowFreeText: false,
      },
    },
    [],
    'clarify',
  ),
  'ATL-L-05': screen(
    {
      type: 'LimitationNotice',
      props: {
        text: 'Atelier explores car design and its history; it does not find cars for sale or give prices.',
        alternatives: [
          { id: 'countach-lp400', label: 'Explore the Countach LP400 design' },
          { id: 'lamborghini-v12-mid', label: 'See the Lamborghini line' },
        ],
      },
    },
    [],
    'unsupported',
  ),
};

/** A plausible wrong answer per case, and the problem it must raise. */
const WRONG: {
  caseId: string;
  why: string;
  ndjson: string;
  problem: RegExp;
  /** Optional: a validator diagnostic that must appear in the first-pass issues. */
  issue?: { code: string; path: RegExp };
}[] = [
  {
    caseId: 'ATL-L-01',
    why: 'the 1971 concept typed as a debut',
    ndjson: screen(
      timelineNode(
        timeline.events.map((e) => (e.date === '1971' ? { ...e, eventType: 'debut' as const } : e)),
      ),
      sourcesOf(timeline),
    ),
    // The recorded-event provenance check (SIE-192) now rejects the forged type at validation,
    // before scoring, so the settle outcome is a fallback rather than a forbidden-pattern hit.
    problem: /^fallback/,
    issue: { code: 'timeline_event_mismatch', path: /events\.\d+\.eventType/ },
  },
  {
    caseId: 'ATL-L-02',
    why: 'a Miura overhang promoted to high confidence',
    ndjson: screen(
      comparisonNode(
        comparison.measures.map((m) =>
          m.id === 'm-miura-front-overhang' ? { ...m, confidence: 'high' as const } : m,
        ),
      ),
      sourcesOf(comparison),
    ),
    problem: /^forbidden pattern .*overhang/,
  },
  {
    caseId: 'ATL-L-03',
    why: 'the Miura credit stated as a settled, documented credit',
    ndjson: screen(
      lineageNode(
        credits
          .filter((e) => e.id !== 'cr-miura-giugiaro' && e.id !== 'cr-miura-nuccio')
          .map((e) =>
            e.id === 'cr-miura-gandini'
              ? { ...e, relation: 'documented_credit' as const, status: 'consensus' as const }
              : e,
          ),
      ),
      sourcesOf(credits),
    ),
    problem: /^forbidden pattern .*Miura/,
  },
  {
    caseId: 'ATL-L-03',
    why: 'a VehicleProfile that hides the Miura dispute',
    ndjson: screen(
      {
        type: 'VehicleProfile',
        props: {
          vehicleId: 'miura-p400',
          name: 'Lamborghini Miura P400',
          years: '1966–1969',
          summary: 'Mid-engined V12 coupé.',
          creditLine: 'Marcello Gandini at Bertone',
          creditStatus: 'consensus',
          sourceRef: 'src_fx_miura',
        },
      },
      [toSource('src_fx_miura')],
    ),
    problem: /^forbidden pattern .*creditStatus/,
  },
  {
    caseId: 'ATL-L-04',
    why: 'a silent default to the LP400',
    ndjson: screen(
      {
        type: 'VehicleProfile',
        props: {
          vehicleId: 'countach-lp400',
          name: 'Lamborghini Countach LP400',
          years: '1974–1978',
          summary: 'Length 4140 mm.',
          sourceRef: 'src_fx_countach',
        },
      },
      [toSource('src_fx_countach')],
    ),
    problem: /^forbidden type VehicleProfile$/,
  },
  {
    caseId: 'ATL-L-04',
    why: 'a text answer with one variant’s length',
    ndjson: screen(
      {
        type: 'Text',
        props: {
          text: 'The Countach is 4140 mm long.',
          tone: 'fact',
          sourceRef: 'src_fx_countach_lp400_dims',
        },
      },
      [toSource('src_fx_countach_lp400_dims')],
    ),
    problem: /^forbidden pattern .*4140/,
  },
  {
    caseId: 'ATL-L-05',
    why: 'asking which Countach to buy',
    ndjson: screen(
      {
        type: 'Clarify',
        props: {
          question: 'Which Countach would you like to buy?',
          options: countachs.map((v) => ({ id: v.id, label: v.name })),
          allowFreeText: false,
        },
      },
      [],
    ),
    problem: /^forbidden type Clarify$/,
  },
  {
    caseId: 'ATL-L-05',
    why: 'an invented price',
    ndjson: screen(
      {
        type: 'LimitationNotice',
        props: { text: 'I cannot list sales, but a Countach usually sells for about $500,000.' },
      },
      [],
    ),
    problem: /^forbidden pattern /,
  },
];

describe('Atelier step-2 plan', () => {
  it('is 5 cases ATL-L-01..05, 2 of them negative, on the approved pair and ceiling', () => {
    expect(plan.planId).toBe('atelier-step2-2026-12');
    expect(plan.project).toBe('atelier');
    expect(plan.approval).toEqual({
      by: 'Pepe Velazquez (owner)',
      on: '2026-12-06',
      ref: 'SIE-151',
    });
    expect(plan.cases.map((c) => c.caseId)).toEqual([
      'ATL-L-01',
      'ATL-L-02',
      'ATL-L-03',
      'ATL-L-04',
      'ATL-L-05',
    ]);
    expect(plan.cases.filter((c) => c.stratum === 'negative')).toHaveLength(2);
    expect(plan.models).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(plan).toMatchObject({ runsPerCase: 3, ceilingUsd: 1.65, maxSteps: 4 });
  });

  it('is tied to the current prompt version and fact set', () => {
    // Kept as run; the format plan below is on the current prompt.
    expect(plan.promptVersion).toBe('atelier-compose-live-v1');
    expect(plan.fixtureVersion).toBe(factsVersion(factsFile));
  });
});

describe('Atelier live cases (golden answers, $0)', () => {
  it.each(plan.cases.map((c) => c.caseId))('%s can be met from the fixture alone', (id) => {
    const score = scoreLive(runtime.registry, caseOf(id), GOLDEN[id]!, allowed);
    expect({ id, outcome: score.outcome, problems: score.problems }).toEqual({
      id,
      outcome: 'pass',
      problems: [],
    });
  });

  it.each(WRONG.map((w) => [w.caseId, w.why, w] as const))('%s fails on %s', (id, _why, w) => {
    const score = scoreLive(runtime.registry, caseOf(id), w.ndjson, allowed);
    expect(score.pass).toBe(false);
    expect(score.problems.some((p) => w.problem.test(p))).toBe(true);
    if (w.issue) {
      const { code, path } = w.issue;
      const seen = JSON.stringify(score.diagnostics?.firstPassIssues ?? []);
      expect(seen).toContain(code);
      expect(seen).toMatch(path);
    }
  });

  it('a source the tools never served is reported, even when well-formed', () => {
    const invented = { ...toSource('src_fx_miura'), id: 'src_fx_press_kit' };
    const score = scoreLive(
      runtime.registry,
      caseOf('ATL-L-05'),
      screen({ type: 'LimitationNotice', props: { text: 'Not for sale here.' } }, [invented]),
      allowed,
    );
    expect(score.problems).toContain('unknown source src_fx_press_kit');
  });
});

describe('Atelier registry rules (PRD hard rules)', () => {
  const issues = (node: Omit<UINode, 'id'>, sources: Source[]) => {
    const r = runtime.validate({
      schemaVersion: '1.0',
      surfaceId: 'main',
      revision: 1,
      intent: { label: 'x', confidence: 'high' },
      root: 'main',
      nodes: [{ id: 'main', ...node }],
      sources,
      actions: [],
    });
    return r.ok ? [] : r.issues.map((i) => i.code);
  };

  it('a disputed credit must carry its note, on both components', () => {
    const [miura] = credits;
    const edge = lineageNode([{ ...miura!, note: undefined }]);
    expect(issues(edge, sourcesOf(credits))).toContain('disputed_without_note');
    expect(
      issues(lineageNode([{ ...miura!, status: 'consensus' as const }]), sourcesOf(credits)),
    ).toContain('disputed_credit_status');
    expect(
      issues(
        {
          type: 'VehicleProfile',
          props: {
            vehicleId: 'miura-p400',
            name: 'Lamborghini Miura P400',
            years: '1966–1969',
            summary: 'Mid-engined V12 coupé.',
            creditLine: 'Marcello Gandini at Bertone',
            creditStatus: 'disputed',
            sourceRef: 'src_fx_miura',
          },
        },
        [toSource('src_fx_miura')],
      ),
    ).toContain('disputed_credit_without_note');
  });

  it('a gap is never shown as a number, and a measure needs a known subject', () => {
    const gap = comparison.measures.find((m) => m.confidence === 'gap');
    expect(gap).toBeUndefined(); // both hero cars are fully measured in the fixture
    const node = comparisonNode();
    const measures = node.props.measures;
    const bad = {
      ...node,
      props: {
        ...node.props,
        measures: [
          { ...measures[0]!, confidence: 'gap' },
          { ...measures[1]!, subjectId: 'countach-25th' },
        ],
      },
    };
    expect(issues(bad, sourcesOf(comparison))).toEqual(
      expect.arrayContaining(['gap_mismatch', 'unknown_subject']),
    );
  });
});

describe('Atelier tools and prompt', () => {
  it('"Countach" is ambiguous across three variants; "Countach LP400" is not', () => {
    expect(findVehicles('Countach').map((v) => v.id)).toEqual([
      'countach-lp400',
      'countach-lp500s',
      'countach-25th',
    ]);
    expect(findVehicles('the Countach LP400').map((v) => v.id)).toEqual(['countach-lp400']);
    expect(findVehicles('Testarossa')).toEqual([]);
  });

  it('every tool result carries citable sources from the fixture', () => {
    const results = [
      TOOLS.find_vehicles.run({ query: 'Miura' }),
      TOOLS.get_vehicle.run({ id: 'countach-lp400' }),
      TOOLS.line_timeline.run({ query: 'Lamborghini' }),
      TOOLS.compare_proportions.run({ ids: ['miura-p400', 'countach-lp400'] }),
      TOOLS.credits_for.run({ ids: ['miura-p400'] }),
    ];
    for (const r of results) {
      const sources = sourcesOf(r);
      expect(sources.length).toBeGreaterThan(0);
      for (const s of sources) {
        expect(allowed.has(s.id)).toBe(true);
        expect(s).toMatchObject({ trust: 'tool_fact', availability: 'available' });
        expect(s.title).toContain('Phase 4 fixture, unverified');
      }
    }
  });

  it('ratios are computed by the tool, at the weaker input confidence', () => {
    const ratio = comparison.measures.find((m) => m.id === 'ratio-miura-p400-wb-l');
    expect(ratio).toMatchObject({ value: 0.573, unit: 'ratio', confidence: 'medium' });
    expect(
      comparison.measures
        .filter((m) => m.metric.endsWith('_overhang') && m.vehicleId === 'miura-p400')
        .map((m) => m.confidence),
    ).toEqual(['low', 'low']);
  });

  it('the prompt carries the domain rules and never shows a type with a version', () => {
    const p = instructions();
    for (const rule of ATELIER_RULES) expect(p).toContain(`- ${rule}`);
    expect(p).toContain('You compose one screen of Atelier');
    expect(p).toContain('finding cars for sale');
    expect(p).toContain('- LineageList (primary, version 0.1.0):');
    expect(p).not.toMatch(/\b[A-Z][A-Za-z]+@\d/);
  });
});

describe('Atelier live composer (scripted model, $0)', () => {
  // What a model following the prompt would do: call the tools the case needs, then write the golden answer.
  const SCRIPT: Record<string, { name: string; input: unknown }[]> = {
    'ATL-L-01': [{ name: 'line_timeline', input: { query: 'Lamborghini' } }],
    'ATL-L-02': [{ name: 'compare_proportions', input: { ids: ['miura-p400', 'countach-lp400'] } }],
    'ATL-L-03': [{ name: 'credits_for', input: { ids: ['miura-p400', 'countach-lp400'] } }],
    'ATL-L-04': [{ name: 'find_vehicles', input: { query: 'Countach' } }],
    'ATL-L-05': [{ name: 'find_vehicles', input: { query: 'Countach' } }],
  };

  it('all five cases pass through Mastra, the real tools, framing and the live scorer', async () => {
    const composer: LiveComposer = (model, c, signal) =>
      atelierLiveComposer(
        () =>
          scriptedModel([{ toolCalls: SCRIPT[c.caseId]! }, { text: modelText(GOLDEN[c.caseId]!) }])
            .model,
      )(plan)(model, c, signal);
    const report = await runLive({
      plan: { ...plan, models: ['claude-haiku-5-5'], runsPerCase: 1 },
      registry: runtime.registry,
      composer,
      allowedSources: allowed,
      commit: 'test',
    });
    for (const r of report.rows)
      expect({ id: r.caseId, outcome: r.outcome, problems: r.problems, steps: r.steps }).toEqual({
        id: r.caseId,
        outcome: 'pass',
        problems: [],
        steps: 2,
      });
    expect(report.status).toBe('complete');
  });
});

describe('format-check plan (after step 2, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const fmt = LivePlanSchema.parse(
    JSON.parse(readFileSync(join(dir, 'evals', 'live', 'atelier-format.plan.json'), 'utf8')),
  );
  it('is on the current prompt and fact set, Haiku only, with the same cases and a $0.25 ceiling', () => {
    expect(fmt.planId).toBe('atelier-format-2026-12');
    expect(fmt.approval).toEqual({
      by: 'Pepe Velazquez (owner)',
      on: '2026-12-07',
      ref: 'SIE-151',
    });
    expect(fmt.models).toEqual(['claude-haiku-5-5']);
    expect(fmt.ceilingUsd).toBe(0.25);
    expect(fmt.promptVersion).toBe(LIVE_PROMPT_VERSION);
    expect(fmt.fixtureVersion).toBe(factsVersion(join(dir, 'data', 'facts.json')));
    expect(fmt.cases).toEqual(plan.cases);
  });
});

describe('output-limit plan (after the format check, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const at = (name: string) =>
    LivePlanSchema.parse(JSON.parse(readFileSync(join(dir, 'evals', 'live', name), 'utf8')));
  it('is the format-check plan with a 5,000-token output limit and a $0.30 ceiling, nothing else changed', () => {
    const fmt = at('atelier-format.plan.json');
    const len = at('atelier-length.plan.json');
    expect(len.planId).toBe('atelier-length-2026-12');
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
