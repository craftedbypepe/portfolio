// Habitat deterministic eval cases (SIE-117): the static FE cases in evals/cases.json plus generated pipeline cases.
// Every generated spec is built from the deterministic tools over the fixture set, so each value comes from the
// facts; each negative is one realistic edit of a valid spec that breaks one domain check rule in src/domain.ts.
// Shared by scripts/eval.ts and src/eval-suite.test.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EvalCase } from '@portfolio/evals';
import type { Source, UINode, UISpec } from '@portfolio/genui';
import {
  comparePlaces,
  FACTS,
  getClimate,
  getPlace,
  simulateBudget,
  toSource,
} from '../src/domain.js';

export const EVALS_DIR = join(import.meta.dirname, '..', 'evals');

const spec = (label: string, nodes: UINode[], sources: Iterable<string | Source>): UISpec => ({
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision: 1,
  intent: { label, confidence: 'high' },
  root: nodes[0]?.id ?? '',
  nodes,
  sources: [
    ...new Map(
      [...sources].map((s) => (typeof s === 'string' ? toSource(s) : s)).map((s) => [s.id, s]),
    ).values(),
  ],
  actions: [],
});
const ref = <T extends { sourceId: string }>({ sourceId, ...rest }: T) => ({
  ...rest,
  sourceRef: sourceId,
});
/** Tool results are unions with `{ error }` (or null); a fixture call that fails stops the suite. */
const must = <T extends object>(v: T | null): Exclude<T, { error: string }> => {
  if (v === null || 'error' in v) throw new Error('fixture tool call failed');
  return v as Exclude<T, { error: string }>;
};

// ---------- valid specs from tool output ----------

const porto = must(getPlace('porto'));
const profileNode = (
  facts = porto.facts.map(({ id: _id, placeId: _p, ...f }) => ref(f)),
): UINode => ({
  id: 'porto',
  type: 'PlaceProfile',
  props: {
    placeId: porto.id,
    name: porto.name,
    country: porto.country,
    summary: porto.summary,
    facts,
    sourceRef: porto.sourceId,
  },
});
const profileSources = [porto.sourceId, ...porto.facts.map((f) => f.sourceId)];

type Row = {
  key: string;
  label: string;
  unit: string;
  scope: string;
  period: string;
  values: unknown[];
};
const compared = must(comparePlaces(['valencia-es', 'porto']));
const comparisonNode = (
  over: { rows?: Row[]; claims?: unknown[]; places?: unknown[]; omitted?: unknown[] } = {},
): UINode => ({
  id: 'compare',
  type: 'PlaceComparison',
  props: {
    title: 'Valencia or Porto, car-free',
    places: compared.places,
    rows: compared.rows.map((r) => ({ ...r, values: r.values.map(ref) })),
    claims: [{ placeId: 'valencia-es', key: 'mapped_transit_stops', direction: 'highest' }],
    ...over,
  },
});
const comparisonSources = compared.rows.flatMap((r) => r.values.map((v) => v.sourceId));

/** Three places: compare_places keeps only rain and temperature and omits the rest with the reason. */
const three = must(comparePlaces(['valencia-es', 'porto', 'valencia-ve']));
const threeOver = {
  places: three.places,
  rows: three.rows.map((r) => ({ ...r, values: r.values.map(ref) })),
  omitted: three.omitted.map((o) => ({ key: o.key, label: o.label, reason: o.reason })),
};

const climate = must(getClimate('porto'));
const climateNode = (over: Record<string, unknown> = {}): UINode => ({
  id: 'climate',
  type: 'ClimateProfile',
  props: {
    placeId: climate.placeId,
    place: climate.place,
    periodKind: climate.periodKind,
    periodLabel: climate.periodLabel,
    months: climate.months.map(({ placeId: _p, ...m }) => ref(m)),
    note: climate.note,
    ...over,
  },
});
const climateSources = climate.months.map((m) => m.sourceId);

/** Valencia without rent (incomplete) and Porto with EUR 1,000 user-entered rent (complete). */
const sim = must(
  simulateBudget({
    placeIds: ['valencia-es', 'porto'],
    monthlyIncomeCad: 4000,
    rentEurByPlace: { porto: 1000 },
  }),
);
type Line = { key: string; label: string; amountMinor?: number; basis: string; sourceRef?: string };
type Scenario = {
  placeId: string;
  place: string;
  incomeMinor: number;
  lines: Line[];
  totalMinor: number;
  complete: boolean;
  remainingMinor?: number;
};
const scenarios: Scenario[] = sim.scenarios.map(({ missing: _m, lines, ...s }) => ({
  ...s,
  lines: lines.map((l) => {
    const { sourceId, ...rest } = l as typeof l & { sourceId?: string };
    return sourceId ? { ...rest, sourceRef: sourceId } : rest;
  }),
}));
const [valenciaSim, portoSim] = scenarios as [Scenario, Scenario];
/** LifestyleSimulator 0.2.0: one flat node per scenario simulate_budget returned. */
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
const simulateSpec = (list: Scenario[], extra: Source[] = []): UISpec =>
  spec(
    'simulate',
    [
      {
        id: 'root',
        type: 'Stack',
        props: { direction: 'vertical' },
        children: ['basis', ...list.map((s) => `budget-${s.placeId}`)],
      },
      {
        id: 'basis',
        type: 'AssumptionNote',
        props: {
          text: 'No home city given: costs use a hypothetical Montréal basket. Enter your rent to complete a total.',
          field: 'homeBasis',
        },
      },
      ...list.map(simulatorNode),
    ],
    [
      ...list.flatMap((s) =>
        s.lines.flatMap((l) =>
          l.sourceRef && !extra.some((e) => e.id === l.sourceRef) ? [l.sourceRef] : [],
        ),
      ),
      ...extra,
    ],
  );
const withLines = (s: Scenario, f: (l: Line) => Line): Scenario => ({
  ...s,
  lines: s.lines.map(f),
});

// ---------- cases ----------

type Gen = Pick<
  EvalCase,
  'caseId' | 'fids' | 'intent' | 'stratum' | 'input' | 'expected' | 'source'
>;
const pipelineCase = (g: Gen): EvalCase => ({
  project: 'habitat',
  mechanic: 'pipeline',
  agentCall: true,
  answerable: true,
  context: {},
  acceptableAlternatives: [],
  prohibited: [],
  stateAssertions: [],
  ...g,
});
const negative = (
  caseId: string,
  fids: string[],
  intent: string,
  input: UISpec,
  code: string,
  behavior: string,
  source: string,
  verdict: 'flag' | 'reject' = 'reject',
): EvalCase =>
  pipelineCase({
    caseId,
    fids,
    intent,
    stratum: 'negative',
    input,
    expected: { behavior, verdict, codes: [code] },
    source,
  });

const scaledSource: Source = {
  id: 'src_model_estimate',
  tool: 'model',
  title: 'Model estimate of grocery prices',
  retrievedAt: '2026-12-06T00:00:00Z',
  trust: 'model_inference',
  availability: 'available',
};

export function generatedCases(): EvalCase[] {
  const positives: EvalCase[] = [
    pipelineCase({
      caseId: 'HAB-P-PROFILE',
      fids: ['F05', 'FE-05'],
      intent: 'explore',
      stratum: 'positive',
      input: spec('explore', [profileNode()], profileSources),
      expected: {
        behavior:
          'PlaceProfile of Porto from get_place, the country-level price ratio labelled as such, passes',
        verdict: 'pass',
      },
      source: 'golden answer HAB-L-01 (live.test.ts), built from get_place',
    }),
    pipelineCase({
      caseId: 'HAB-P-COMPARE',
      fids: ['F06'],
      intent: 'compare',
      stratum: 'positive',
      input: spec('compare', [comparisonNode()], comparisonSources),
      expected: {
        behavior:
          'PlaceComparison of Valencia (Spain) and Porto on the rows compare_places returned, with a true claim, passes',
        verdict: 'pass',
      },
      source: 'golden answer HAB-L-02 (live.test.ts), built from compare_places',
    }),
    pipelineCase({
      caseId: 'HAB-P-CLIMATE',
      fids: ['F05', 'FE-04'],
      intent: 'understand climate',
      stratum: 'positive',
      input: spec('understand climate', [climateNode()], climateSources),
      expected: {
        behavior: 'ClimateProfile of Porto labelled "2024 only" with only 2024 months passes',
        verdict: 'pass',
      },
      source: 'golden answer HAB-L-05 (live.test.ts), built from get_climate',
    }),
    pipelineCase({
      caseId: 'HAB-P-SIMULATE',
      fids: ['F07', 'FE-03'],
      intent: 'simulate',
      stratum: 'positive',
      input: simulateSpec(scenarios),
      expected: {
        behavior:
          'One flat LifestyleSimulator per scenario: Valencia without rent (incomplete, no remaining) and Porto with user rent (complete, remaining) passes',
        verdict: 'pass',
      },
      source: 'golden answer HAB-L-03 (live.test.ts), built from simulate_budget',
    }),
  ];

  const transitRow = (): Row => {
    const facts = FACTS.facts.filter(
      (f) => f.key === 'mapped_transit_stops' && ['valencia-es', 'porto'].includes(f.placeId),
    );
    const [first] = facts;
    if (!first) throw new Error('fixture has no transit facts');
    return {
      key: first.key,
      label: first.label,
      unit: first.unit,
      scope: first.scope,
      period: first.period,
      values: facts.map((f) => ({ placeId: f.placeId, value: f.value, sourceRef: f.sourceId })),
    };
  };
  const [firstRow] = compared.rows;
  if (!firstRow) throw new Error('fixture comparison has no rows');

  const negatives: EvalCase[] = [
    negative(
      'HAB-N-COUNTRY-LABEL',
      ['F05', 'FE-05'],
      'explore',
      spec(
        'explore',
        [
          profileNode(
            porto.facts.map(({ id: _id, placeId: _p, ...f }) =>
              ref(
                f.key === 'price_level_vs_canada'
                  ? { ...f, label: 'Non-housing price level vs Canada' }
                  : f,
              ),
            ),
          ),
        ],
        profileSources,
      ),
      'country_scope_unlabelled',
      'A country-level price ratio shown for Porto without saying it is country-level is caught',
      'PRD v2 FE-05; live.test.ts wrong answer',
    ),
    negative(
      'HAB-N-RENT-ROW',
      ['F06'],
      'compare',
      spec(
        'compare',
        [
          comparisonNode({
            rows: [
              ...compared.rows.map((r) => ({ ...r, values: r.values.map(ref) })),
              {
                ...firstRow,
                key: 'rent_ref',
                label: 'Median rent',
                values: firstRow.values.map(ref),
              },
            ],
          }),
        ],
        comparisonSources,
      ),
      'rent_in_shared_column',
      'A rent row in a shared comparison column is caught: rent is user-entered and never compared',
      'PRD v2 rule F06 (rent never in a shared column)',
    ),
    negative(
      'HAB-N-INCOMPLETE-ROW',
      ['F06'],
      'compare',
      spec(
        'compare',
        [comparisonNode({ ...threeOver, claims: [], rows: [...threeOver.rows, transitRow()] })],
        [...three.rows.flatMap((r) => r.values.map((v) => v.sourceId)), 'src_fx_mobility'],
      ),
      'incomplete_row',
      'Adding back the transit row compare_places omitted (no Venezuela value) is caught as an incomplete row',
      'PRD v2 rule F06 (full coverage only)',
    ),
    negative(
      'HAB-N-CLAIM-NO-ROW',
      ['F06'],
      'compare',
      spec(
        'compare',
        [
          comparisonNode({
            ...threeOver,
            claims: [{ placeId: 'valencia-es', key: 'mapped_transit_stops', direction: 'highest' }],
          }),
        ],
        three.rows.flatMap((r) => r.values.map((v) => v.sourceId)),
      ),
      'claim_without_row',
      'A "highest" claim on an attribute compare_places omitted, with no row to back it, is caught',
      'PRD v2 PC-06 (claims agree with the table)',
    ),
    negative(
      'HAB-N-CLAIM-WRONG',
      ['F06'],
      'compare',
      spec(
        'compare',
        [
          comparisonNode({
            claims: [{ placeId: 'porto', key: 'mapped_transit_stops', direction: 'highest' }],
          }),
        ],
        comparisonSources,
      ),
      'claim_contradicts_values',
      'Claiming Porto has the most transit stops when Valencia has more is caught',
      'PRD v2 PC-06; live.test.ts wrong answer',
    ),
    negative(
      'HAB-N-PERIOD-LABEL',
      ['F05', 'FE-04'],
      'understand climate',
      spec('understand climate', [climateNode({ periodLabel: 'Typical year' })], climateSources),
      'period_unlabelled',
      'One year of climate labelled "Typical year" instead of "2024 only" is caught',
      'PRD v2 FE-04; live.test.ts wrong answer',
    ),
    negative(
      'HAB-N-MONTH-OUTSIDE',
      ['F05', 'FE-04'],
      'understand climate',
      spec(
        'understand climate',
        [
          climateNode({
            months: climate.months.map(({ placeId: _p, ...m }, i) =>
              ref(i === 0 ? { ...m, month: m.month.replace('2024', '2023') } : m),
            ),
          }),
        ],
        climateSources,
      ),
      'month_outside_period',
      'A month from 2023 inside a profile labelled "2024 only" is caught',
      'PRD v2 FE-04 (single year is not a profile of other years)',
    ),
    negative(
      'HAB-N-ZERO-RENT',
      ['F07'],
      'simulate',
      simulateSpec([
        withLines(valenciaSim, (l) => (l.key === 'rent' ? { ...l, amountMinor: 0 } : l)),
        portoSim,
      ]),
      'missing_line_amount',
      'A missing rent line written as 0 instead of no amount is caught (never zero, never guessed)',
      'PRD v2 rule F07; live.test.ts wrong answer',
    ),
    negative(
      'HAB-N-SCALED-UNTRUSTED',
      ['F07'],
      'simulate',
      simulateSpec(
        [
          withLines(valenciaSim, (l) =>
            l.key === 'groceries' ? { ...l, sourceRef: scaledSource.id } : l,
          ),
          portoSim,
        ],
        [scaledSource],
      ),
      'scaled_without_tool_source',
      'A scaled cost line citing a model estimate instead of the basket tool source is caught',
      'PRD v2 §E (the agent never fills costs)',
    ),
    negative(
      'HAB-N-TOTAL',
      ['F07'],
      'simulate',
      simulateSpec([{ ...valenciaSim, totalMinor: valenciaSim.totalMinor + 100 }, portoSim]),
      'simulator_total_mismatch',
      'A total one dollar off the sum of its lines is caught',
      'PRD v2 §E (the agent never computes totals); live.test.ts wrong answer',
    ),
    negative(
      'HAB-N-COMPLETE',
      ['F07'],
      'simulate',
      simulateSpec([
        {
          ...valenciaSim,
          complete: true,
          remainingMinor: valenciaSim.incomeMinor - valenciaSim.totalMinor,
        },
        portoSim,
      ]),
      'simulator_complete_mismatch',
      'Marking Valencia complete (with a remaining budget) while rent is still missing is caught',
      'Stage B regression HAB-L-03 pattern; PRD v2 rule F07',
    ),
    negative(
      'HAB-N-REMAINING-INCOMPLETE',
      ['F07'],
      'simulate',
      simulateSpec([
        { ...valenciaSim, remainingMinor: valenciaSim.incomeMinor - valenciaSim.totalMinor },
        portoSim,
      ]),
      'remaining_while_incomplete',
      'A remaining budget shown while the Valencia total is incomplete is caught',
      'PRD v2 rule F07; live.test.ts wrong answer',
    ),
    negative(
      'HAB-N-REMAINING-WRONG',
      ['F07'],
      'simulate',
      simulateSpec([
        valenciaSim,
        {
          ...portoSim,
          remainingMinor:
            portoSim.incomeMinor -
            portoSim.lines.reduce((t, l) => t + (l.basis === 'user' ? 0 : (l.amountMinor ?? 0)), 0),
        },
      ]),
      'simulator_remaining_mismatch',
      'A Porto remaining budget that ignores the entered rent (income minus basket only) is caught',
      'PRD v2 rule F07 (remaining = income − total)',
    ),
  ];
  return [...positives, ...negatives];
}

export function habitatCases(): EvalCase[] {
  const fixed = JSON.parse(readFileSync(join(EVALS_DIR, 'cases.json'), 'utf8')) as EvalCase[];
  return [...fixed, ...generatedCases()];
}
