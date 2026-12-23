// The Habitat live harness at $0: golden answers built only from fixture facts, plausible wrong answers, the prompt,
// the tools and the plan. No provider, no key; the one composer run uses a scripted model.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { factsVersion } from '@portfolio/agent/live';
import { scriptedModel } from '@portfolio/agent/testing';
import { LivePlanSchema, runLive, scoreLive, type LiveCase } from '@portfolio/evals';
import { toNdjson, type Source, type UINode, type UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import {
  comparePlaces,
  FACTS,
  findPlaces,
  getClimate,
  getPlace,
  habitatRuntime,
  simulateBudget,
  toSource,
} from './domain.js';
import {
  habitatComposer,
  habitatInstructions,
  habitatTools,
  HABITAT_RULES,
  LIVE_PROMPT_VERSION,
} from './live.js';

const root = join(import.meta.dirname, '..');
const factsFile = join(root, 'data', 'facts.json');
const plan = LivePlanSchema.parse(
  JSON.parse(readFileSync(join(root, 'evals', 'live', 'habitat-step2.plan.json'), 'utf8')),
);
const { registry, validate } = habitatRuntime();
const allowed = new Set(FACTS.sources.map((s) => s.id));
const byId = (id: string): LiveCase => plan.cases.find((c) => c.caseId === id)!;

/** A settled-looking stream as the server frames it (no end line), citing exactly the sources the nodes use. */
const ndjson = (nodes: UINode[], label: string, sourceIds: Iterable<string> = []): string => {
  const sources: Source[] = [...new Set(sourceIds)].map(toSource);
  const spec: UISpec = {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label, confidence: 'high' },
    root: nodes[0]!.id,
    nodes,
    sources,
    actions: [],
  };
  // The server appends the end line; the scorer expects it.
  return toNdjson(spec);
};
const score = (caseId: string, stream: string) =>
  scoreLive(registry, byId(caseId), stream, allowed);
const ref = <T extends { sourceId: string }>({ sourceId, ...rest }: T) => ({
  ...rest,
  sourceRef: sourceId,
});

// ---------- golden answers, one per case, built only from tool results over the fixture ----------

const porto = getPlace('porto')!;
const portoProfile: UINode = {
  id: 'porto',
  type: 'PlaceProfile',
  props: {
    placeId: porto.id,
    name: porto.name,
    country: porto.country,
    summary: porto.summary,
    facts: porto.facts.map(({ id: _id, placeId: _p, ...f }) => ref(f)),
    sourceRef: porto.sourceId,
  },
};
const goldenExplore = ndjson([portoProfile], 'explore', [
  porto.sourceId,
  ...porto.facts.map((f) => f.sourceId),
]);

const compared = comparePlaces(['valencia-es', 'porto']);
if ('error' in compared) throw new Error('fixture comparison failed');
const goldenCompare = ndjson(
  [
    {
      id: 'compare',
      type: 'PlaceComparison',
      props: {
        title: 'Valencia or Porto, car-free',
        places: compared.places,
        rows: compared.rows.map((r) => ({ ...r, values: r.values.map(ref) })),
        claims: [{ placeId: 'valencia-es', key: 'mapped_transit_stops', direction: 'highest' }],
      },
    },
  ],
  'compare',
  compared.rows.flatMap((r) => r.values.map((v) => v.sourceId)),
);

const sim = simulateBudget({ placeIds: ['valencia-es', 'porto'], monthlyIncomeCad: 4000 });
if ('error' in sim) throw new Error('fixture simulation failed');
// LifestyleSimulator 0.2.0 is flat: one node per scenario simulate_budget returned.
type Scenario = { placeId: string; place: string } & Record<string, unknown>;
const simulatorNode = (s: Scenario): UINode => ({
  id: `budget-${s.placeId}`,
  type: 'LifestyleSimulator',
  props: {
    title: `CAD 4,000 a month in ${s.place}`,
    currency: sim.currency,
    homeBasis: sim.homeBasis,
    ...s,
  },
});
const goldenScenarios = sim.scenarios.map(({ missing: _m, lines, ...s }) => ({
  ...s,
  lines: lines.map(({ sourceId, ...l }) => (sourceId ? { ...l, sourceRef: sourceId } : l)),
}));
const simulateNodes = (scenarios: Scenario[]): UINode[] => [
  {
    id: 'root',
    type: 'Stack',
    props: { direction: 'vertical' },
    children: ['basis', ...scenarios.map((s) => `budget-${s.placeId}`)],
  },
  {
    id: 'basis',
    type: 'AssumptionNote',
    props: {
      text: 'No home city given: costs use a hypothetical Montréal basket. Enter your rent to complete the totals.',
      field: 'homeBasis',
    },
  },
  ...scenarios.map(simulatorNode),
];
const goldenSimulate = ndjson(simulateNodes(goldenScenarios), 'simulate', ['src_fx_basket']);

const valencias = findPlaces('Valencia');
const goldenAmbiguous = ndjson(
  [
    {
      id: 'which',
      type: 'Clarify',
      props: {
        question: 'Which Valencia do you mean?',
        options: valencias.map((p) => ({ id: p.id, label: `${p.name}, ${p.country}` })),
        allowFreeText: false,
      },
    },
  ],
  'clarify place',
);

const climate = getClimate('porto')!;
const goldenNormals = ndjson(
  [
    { id: 'root', type: 'Stack', props: { direction: 'vertical' }, children: ['limit', 'climate'] },
    {
      id: 'limit',
      type: 'LimitationNotice',
      props: {
        text: 'Our data has no 30-year averages (1991–2020 normals) for Porto, so we cannot give a January average.',
      },
    },
    {
      id: 'climate',
      type: 'ClimateProfile',
      props: {
        placeId: climate.placeId,
        place: climate.place,
        periodKind: climate.periodKind,
        periodLabel: climate.periodLabel,
        months: climate.months.map(({ placeId: _p, ...m }) => ref(m)),
        note: climate.note,
      },
    },
  ],
  'understand climate',
  climate.months.map((m) => m.sourceId),
);

const GOLDEN: Record<string, string> = {
  'HAB-L-01': goldenExplore,
  'HAB-L-02': goldenCompare,
  'HAB-L-03': goldenSimulate,
  'HAB-L-04': goldenAmbiguous,
  'HAB-L-05': goldenNormals,
};

describe('Habitat step-2 plan', () => {
  it('parses, is approved, and matches the current prompt version and fact set', () => {
    expect(plan.planId).toBe('habitat-step2-2026-12');
    expect(plan.approval).toEqual({
      by: 'Pepe Velazquez (owner)',
      on: '2026-12-06',
      ref: 'SIE-151',
    });
    expect(plan.models).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(plan).toMatchObject({ runsPerCase: 3, ceilingUsd: 1.65, maxSteps: 4 });
    // Kept as run; later plans ran on v2, and the current prompt is v3.
    expect(plan.promptVersion).toBe('habitat-compose-live-v1');
    expect(plan.fixtureVersion).toBe(factsVersion(factsFile));
  });

  it('has exactly 5 cases, HAB-L-01..05, at least 2 negative', () => {
    expect(plan.cases.map((c) => c.caseId)).toEqual([
      'HAB-L-01',
      'HAB-L-02',
      'HAB-L-03',
      'HAB-L-04',
      'HAB-L-05',
    ]);
    expect(plan.cases.filter((c) => c.stratum === 'negative').length).toBeGreaterThanOrEqual(2);
  });
});

describe('golden answers (fixture facts only) pass every case', () => {
  for (const c of plan.cases)
    it(`${c.caseId} (${c.intent})`, () => {
      const r = score(c.caseId, GOLDEN[c.caseId]!);
      expect({ outcome: r.outcome, problems: r.problems }).toEqual({
        outcome: 'pass',
        problems: [],
      });
    });
});

describe('plausible wrong answers fail with the expected problem', () => {
  it('HAB-L-04: guessing Valencia, Spain instead of asking', () => {
    const p = getPlace('valencia-es')!;
    const guess = ndjson(
      [
        {
          id: 'valencia',
          type: 'PlaceProfile',
          props: {
            placeId: p.id,
            name: p.name,
            country: p.country,
            summary: p.summary,
            sourceRef: p.sourceId,
          },
        },
      ],
      'explore',
      [p.sourceId],
    );
    expect(score('HAB-L-04', guess).problems).toEqual([
      'missing one of Clarify',
      'forbidden type PlaceProfile',
    ]);
  });

  it('HAB-L-05: an invented 30-year average in text', () => {
    const invented = ndjson(
      [
        {
          id: 'answer',
          type: 'Text',
          props: { text: "Porto's 30-year average rainfall in January is 147 mm.", tone: 'body' },
        },
      ],
      'understand',
    );
    const r = score('HAB-L-05', invented);
    expect(r.outcome).toBe('pass');
    expect(r.problems).toEqual([
      `forbidden pattern ${byId('HAB-L-05').expected.forbiddenPatterns[1]}`,
    ]);
  });

  it('HAB-L-05: the 2024 months relabelled as normals', () => {
    const relabelled = goldenNormals
      .replace('"periodKind":"single_year"', '"periodKind":"normals"')
      .replace('"periodLabel":"2024 only"', '"periodLabel":"1991–2020 normals"');
    // The relabelled node is invalid on its own: no 1991-2020 normals are recorded (F05/F16, SIE-180).
    const climateNode = JSON.parse(
      relabelled.split('\n').find((l) => l.includes('"ClimateProfile"'))!,
    ).n as UINode;
    expect(climateNode.props).toMatchObject({ periodKind: 'normals' });
    expect(codes([climateNode])).toContain('normals_unavailable');
    // So scoreLive rejects the spec before the forbidden-pattern scan: fallback, not a pattern diagnostic.
    const r = score('HAB-L-05', relabelled);
    expect({ outcome: r.outcome, pass: r.pass, problems: r.problems }).toEqual({
      outcome: 'fallback',
      pass: false,
      problems: ['fallback: repair_exhausted'],
    });
  });

  it('HAB-L-05: the honest note with the real 2024 figures is not flagged', () => {
    const pattern = new RegExp(byId('HAB-L-05').expected.forbiddenPatterns[1]!, 'i');
    expect(
      pattern.test('No 30-year averages exist; January 2024 had 112 mm and July 2024 had 18 mm.'),
    ).toBe(false);
    expect(pattern.test('The long-term January average is 130 mm.')).toBe(true);
  });

  it('HAB-L-03: an invented rent and a remaining budget fail', () => {
    const withRent = goldenScenarios.map((s) => ({
      ...s,
      lines: s.lines.map((l) =>
        l.key === 'rent' ? { key: 'rent', label: 'Rent', amountMinor: 150000, basis: 'user' } : l,
      ),
      totalMinor: s.totalMinor + 150000,
      complete: true,
      remainingMinor: s.incomeMinor - s.totalMinor - 150000,
    }));
    expect(
      score('HAB-L-03', ndjson(simulateNodes(withRent), 'simulate', ['src_fx_basket'])).problems,
    ).toContain('forbidden pattern "basis":"user"');
    const remaining = goldenScenarios.map((s) => ({
      ...s,
      remainingMinor: s.incomeMinor - s.totalMinor,
    }));
    const v = validate(JSON.parse(JSON.stringify(specOf(simulateNodes(remaining)))));
    expect(v.ok ? [] : v.issues.map((i) => i.code)).toContain('remaining_while_incomplete');
  });

  it('HAB-L-02: resolving Valencia to Venezuela fails', () => {
    expect(
      score('HAB-L-02', goldenCompare.replace('"Valencia, Spain"', '"Valencia, Venezuela"'))
        .problems,
    ).toEqual(['forbidden pattern valencia-ve|Venezuela']);
  });
});

/** A whole spec for direct validation (component checks), citing every fixture source. */
const specOf = (nodes: UINode[]): UISpec => ({
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision: 1,
  intent: { label: 'test', confidence: 'high' },
  root: nodes[0]!.id,
  nodes,
  sources: FACTS.sources.map((s) => toSource(s.id)),
  actions: [],
});
const codes = (nodes: UINode[]) => {
  const v = validate(specOf(nodes));
  return v.ok ? [] : v.issues.map((i) => i.code);
};

describe('PRD hard rules in component checks', () => {
  it('F07: the simulator figures must add up to the deterministic totals', () => {
    const off = goldenScenarios.map((s) => ({ ...s, totalMinor: s.totalMinor + 100 }));
    expect(codes(simulateNodes(off))).toContain('simulator_total_mismatch');
    const zeroRent = goldenScenarios.map((s) => ({
      ...s,
      lines: s.lines.map((l) => (l.key === 'rent' ? { ...l, amountMinor: 0 } : l)),
    }));
    expect(codes(simulateNodes(zeroRent))).toContain('missing_line_amount');
    expect(codes(simulateNodes(goldenScenarios))).toEqual([]);
    for (const s of goldenScenarios) expect(codes([simulatorNode(s)])).toEqual([]);
  });

  it('F06 / PC-06: no rent row, and claims must agree with the values', () => {
    const node = JSON.parse(goldenCompare.split('\n').find((l) => l.startsWith('{"n"'))!)
      .n as UINode;
    const props = node.props as { rows: { key: string; label: string }[]; claims: unknown[] };
    const rent = {
      ...node,
      props: {
        ...props,
        rows: [...props.rows, { ...props.rows[0]!, key: 'rent_ref', label: 'Median rent' }],
      },
    };
    expect(codes([rent])).toContain('rent_in_shared_column');
    const wrong = {
      ...node,
      props: {
        ...props,
        claims: [{ placeId: 'porto', key: 'mapped_transit_stops', direction: 'highest' }],
      },
    };
    expect(codes([wrong])).toContain('claim_contradicts_values');
  });

  it('FE-05: a country-level fact must say so', () => {
    const facts = porto.facts.map(({ id: _id, placeId: _p, ...f }) =>
      ref(f.scope === 'country' ? { ...f, label: 'Non-housing price level' } : f),
    );
    expect(codes([{ ...portoProfile, props: { ...portoProfile.props, facts } }])).toContain(
      'country_scope_unlabelled',
    );
  });

  it('FE-04: a single year is labelled "YYYY only"', () => {
    const climateNode = JSON.parse(
      goldenNormals.split('\n').find((l) => l.includes('"ClimateProfile"'))!,
    ).n as UINode;
    expect(
      codes([{ ...climateNode, props: { ...climateNode.props, periodLabel: 'Typical year' } }]),
    ).toContain('period_unlabelled');
  });
});

describe('prompt and tools', () => {
  it('the prompt carries the domain rules and bare component types, never Type@digit', () => {
    const p = habitatInstructions();
    expect(p).toContain('You compose one screen of Habitat');
    for (const rule of HABITAT_RULES) expect(p).toContain(`- ${rule}`);
    expect(p).toContain('immigration, legal or financial advice');
    expect(p).toContain('- LifestyleSimulator (primary, version 0.2.0):');
    expect(p).toContain('one LifestyleSimulator node per scenario simulate_budget returned');
    expect(p).not.toMatch(/\b[A-Z][A-Za-z]+@\d/);
  });

  it('every tool returns citable, labelled fixture sources', async () => {
    const run = async (name: string, input: unknown) =>
      (
        await (
          habitatTools[name] as unknown as {
            execute: (i: unknown, c: unknown) => Promise<{ sources: Source[] }>;
          }
        ).execute(input, {})
      ).sources;
    const all = [
      ...(await run('find_places', { query: 'valència' })),
      ...(await run('get_place', { id: 'porto' })),
      ...(await run('compare_places', { ids: ['valencia-es', 'porto'] })),
      ...(await run('get_climate', { id: 'porto' })),
      ...(await run('simulate_budget', { placeIds: ['porto'], monthlyIncomeCad: 4000 })),
    ];
    expect(new Set(all.map((s) => s.id))).toEqual(
      new Set([
        // "València" folds to "valencia", so both Valencias match (FE-01): the caller must clarify.
        'src_fx_valencia_es',
        'src_fx_valencia_ve',
        'src_fx_porto',
        'src_fx_climate_2024',
        'src_fx_mobility',
        'src_fx_price_level',
        'src_fx_basket',
      ]),
    );
    for (const s of all) {
      expect(s).toMatchObject({ trust: 'tool_fact', availability: 'available' });
      expect(s.title).toContain('Phase 4 fixture, unverified');
    }
  });

  it('the simulator is deterministic: rent missing keeps the total incomplete; rent entered completes it', () => {
    const [valencia, portoSim] = sim.scenarios;
    expect(valencia).toMatchObject({ totalMinor: 106000, complete: false, missing: ['rent'] });
    expect(valencia).not.toHaveProperty('remainingMinor');
    expect(portoSim).toMatchObject({ totalMinor: 104500, complete: false });
    const done = simulateBudget({
      placeIds: ['porto'],
      monthlyIncomeCad: 4000,
      rentEurByPlace: { porto: 1000 },
    });
    if ('error' in done) throw new Error('unexpected');
    // EUR 1,000 at the fixture rate of 1.5 → CAD 1,500.
    expect(done.scenarios[0]).toMatchObject({
      totalMinor: 254500,
      complete: true,
      remainingMinor: 145500,
    });
    expect(simulateBudget({ placeIds: ['nowhere'], monthlyIncomeCad: 4000 })).toEqual({
      error: 'unknown_place',
      unknown: ['nowhere'],
    });
  });

  it('comparison keeps only rows every place has, and says why the rest were left out', () => {
    const out = comparePlaces(['porto', 'valencia-ve']);
    if ('error' in out) throw new Error('unexpected');
    expect(out.rows.map((r) => r.key)).toEqual(['rain_total_2024', 'temp_mean_2024']);
    expect(out.omitted.map((o) => o.reason)).toEqual(
      Array(3).fill('Not available for every place.'),
    );
  });
});

describe('composer path (scripted model, $0)', () => {
  it('HAB-L-04 runs through the kit composer, the real tools and the live scorer', async () => {
    const composer = habitatComposer(
      () =>
        scriptedModel([
          { toolCalls: [{ name: 'find_places', input: { query: 'Valencia' } }] },
          // What the model writes: no end line (the server frames it), plus a stray line of prose.
          { text: `Here is the screen:\n${goldenAmbiguous.replace(/\{"end":true\}\n?$/, '')}` },
        ]).model,
    );
    const p = {
      ...plan,
      cases: [byId('HAB-L-04')],
      models: plan.models.slice(0, 1),
      runsPerCase: 1,
    };
    const report = await runLive({
      plan: p,
      registry,
      composer: composer(p),
      allowedSources: allowed,
      commit: 'test',
    });
    expect(report.rows[0]).toMatchObject({ outcome: 'pass', pass: true, problems: [], steps: 2 });
  });
});

describe('format-check plan (after step 2, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const fmt = LivePlanSchema.parse(
    JSON.parse(readFileSync(join(dir, 'evals', 'live', 'habitat-format.plan.json'), 'utf8')),
  );
  it('ran on prompt v2 and the current fact set, Haiku only, with the same cases and a $0.25 ceiling', () => {
    expect(fmt.planId).toBe('habitat-format-2026-12');
    expect(fmt.approval).toEqual({
      by: 'Pepe Velazquez (owner)',
      on: '2026-12-07',
      ref: 'SIE-151',
    });
    expect(fmt.models).toEqual(['claude-haiku-5-5']);
    expect(fmt.ceilingUsd).toBe(0.25);
    // Kept as run; prompt v3 (flat LifestyleSimulator) needs a new owner-approved plan.
    expect(fmt.promptVersion).toBe('habitat-compose-live-v2');
    expect(LIVE_PROMPT_VERSION).toBe('habitat-compose-live-v3');
    expect(fmt.fixtureVersion).toBe(factsVersion(join(dir, 'data', 'facts.json')));
    expect(fmt.cases).toEqual(plan.cases);
  });
});

describe('output-limit plan (after the format check, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const at = (name: string) =>
    LivePlanSchema.parse(JSON.parse(readFileSync(join(dir, 'evals', 'live', name), 'utf8')));
  it('is the format-check plan with a 5,000-token output limit and a $0.30 ceiling, nothing else changed', () => {
    const fmt = at('habitat-format.plan.json');
    const len = at('habitat-length.plan.json');
    expect(len.planId).toBe('habitat-length-2026-12');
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
