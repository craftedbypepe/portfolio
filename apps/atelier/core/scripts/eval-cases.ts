// Atelier deterministic eval cases ($0, SIE-115): the static cases in evals/cases.json plus pipeline cases whose
// specs are built only from the deterministic tools over the fact set. Positives are tool output as a composer
// should render it; each negative changes one value so that exactly one registry check rule fires.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EvalCase } from '@portfolio/evals';
import type { Source, UINode, UISpec } from '@portfolio/genui';
import {
  compareProportions,
  creditsFor,
  getVehicle,
  lineTimeline,
  toSource,
  type Vehicle,
} from '../src/domain.js';

export const evalsDir = join(import.meta.dirname, '..', 'evals');

/** A retrieved web page: present and available, but not a `tool_fact`, so it cannot back an Atelier fact. */
const UNTRUSTED: Source = {
  id: 'src_web_forum',
  tool: 'web_search',
  title: 'Enthusiast forum thread (retrieved, untrusted)',
  retrievedAt: '2026-12-06T00:00:00Z',
  trust: 'retrieved_untrusted',
  availability: 'available',
};

const sourcesFor = (ids: Iterable<string>, extra: Source[] = []): Source[] => [
  ...[...new Set(ids)].map(toSource),
  ...extra,
];

/** One screen with a single primary node, as in the live harness goldens. */
const screen = (intent: string, node: Omit<UINode, 'id'>, sources: Source[]): UISpec => ({
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision: 1,
  intent: { label: intent, confidence: 'high' },
  root: 'main',
  nodes: [{ id: 'main', ...node }],
  sources,
  actions: [],
});

// ---------- tool output ----------

/** The fact set must hold what a case is built from; a missing record is a fixture error, not a case. */
const must = <T>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`Fact set has no ${what}`);
  return value;
};
const lp400 = must(getVehicle('countach-lp400'), 'countach-lp400');
const miura = must(getVehicle('miura-p400'), 'miura-p400');
const lp400Credit = must(
  creditsFor([lp400.id]).find((c) => c.relation === 'documented_credit'),
  'LP400 documented credit',
);
const miuraCredit = must(
  creditsFor([miura.id]).find((c) => c.id === 'cr-miura-gandini'),
  'Miura Gandini credit',
);
const timeline = must(lineTimeline('Lamborghini'), 'Lamborghini line');
// LP400 has every dimension; LP500S has none, so the positive comparison also exercises gaps.
const comparison = compareProportions([lp400.id, 'countach-lp500s']);
const credits = creditsFor([miura.id, lp400.id]);

type Measure = (typeof comparison.measures)[number];
type Edge = (typeof credits)[number];
type TimelineEvent = (typeof timeline.events)[number];

const profileNode = (
  v: Vehicle,
  credit: Edge,
  edit: (p: Record<string, unknown>) => Record<string, unknown> = (p) => p,
) => ({
  type: 'VehicleProfile',
  props: edit({
    vehicleId: v.id,
    name: v.name,
    years: v.years,
    summary: v.summary,
    creditLine: `${credit.from}, ${credit.role}`,
    creditStatus: credit.status,
    ...(credit.note ? { creditNote: credit.note } : {}),
    sourceRef: v.sourceId,
  }),
});
const profileSources = (v: Vehicle, credit: Edge) => sourcesFor([v.sourceId, credit.sourceId]);

const timelineNode = (edit: (e: TimelineEvent) => Partial<TimelineEvent> = () => ({})) => ({
  type: 'GenerationTimeline',
  props: {
    title: timeline.line.name,
    events: timeline.events.map((e) => {
      const x = { ...e, ...edit(e) };
      return {
        id: x.id,
        date: x.date,
        eventType: x.eventType,
        label: x.label,
        sourceRef: x.sourceId,
      };
    }),
  },
});
const timelineSources = (extra: Source[] = []) =>
  sourcesFor([timeline.line.sourceId, ...timeline.events.map((e) => e.sourceId)], extra);

type MeasureProps = {
  id: string;
  subjectId: string;
  metric: string;
  value?: number;
  unit: string;
  confidence: string;
  sourceRef: string;
};
const comparisonNode = (edit: (m: Measure, p: MeasureProps) => MeasureProps = (_, p) => p) => ({
  type: 'DesignComparison',
  props: {
    title: 'Countach LP400 and Countach LP500S',
    subjects: comparison.subjects.map((s) => ({ id: s.id, label: s.name })),
    measures: comparison.measures.map((m) =>
      edit(m, {
        id: m.id,
        subjectId: m.vehicleId,
        metric: m.metric,
        ...('value' in m ? { value: m.value } : {}),
        unit: m.unit,
        confidence: m.confidence,
        sourceRef: m.sourceId,
      }),
    ),
    summary:
      'The LP400 has cited dimensions and a computed wheelbase-to-length ratio; the LP500S has no measured values in the fact set, so its dimensions are gaps.',
  },
});
const comparisonSources = (extra: Source[] = []) =>
  sourcesFor(
    [...comparison.subjects.map((s) => s.sourceId), ...comparison.measures.map((m) => m.sourceId)],
    extra,
  );

const lineageNode = (edit: (e: Edge) => Partial<Edge> & { sourceId?: string } = () => ({})) => ({
  type: 'LineageList',
  props: {
    title: 'Who designed the Miura P400 and the Countach LP400',
    edges: credits.map((e) => {
      const x = { ...e, ...edit(e) };
      return {
        id: x.id,
        from: x.from,
        to: x.to,
        relation: x.relation,
        status: x.status,
        role: x.role,
        ...(x.note ? { note: x.note } : {}),
        sourceRef: x.sourceId,
      };
    }),
  },
});
const lineageSources = (extra: Source[] = []) =>
  sourcesFor(
    credits.map((e) => e.sourceId),
    extra,
  );

// ---------- pipeline cases ----------

type PipelineDef = {
  id: string;
  fids: string[];
  intent: string;
  spec: UISpec;
  behavior: string;
  verdict: 'pass' | 'reject' | 'flag';
  codes?: string[];
  source: string;
};

const DEFS: PipelineDef[] = [
  // Positives: one per registry extension, straight from tool output.
  {
    id: 'ATL-P-01',
    fids: ['F-07'],
    intent: 'understand',
    spec: screen('understand', profileNode(lp400, lp400Credit), profileSources(lp400, lp400Credit)),
    behavior:
      'The Countach LP400 profile with its consensus Gandini credit and status renders as given',
    verdict: 'pass',
    source: 'get_vehicle + credits_for (Atelier fixture)',
  },
  {
    id: 'ATL-P-02',
    fids: ['F-05'],
    intent: 'trace',
    spec: screen('trace', timelineNode(), timelineSources()),
    behavior:
      'The Lamborghini line timeline, five typed and cited events, renders as given (ATL-L-01 shape)',
    verdict: 'pass',
    source: 'line_timeline (Atelier fixture)',
  },
  {
    id: 'ATL-P-03',
    fids: ['F-04', 'F-03'],
    intent: 'compare',
    spec: screen('compare', comparisonNode(), comparisonSources()),
    behavior:
      'LP400 vs LP500S: LP400 values with confidence and computed ratio, LP500S shown as gaps with no value',
    verdict: 'pass',
    source: 'compare_proportions (Atelier fixture)',
  },
  {
    id: 'ATL-P-04',
    fids: ['F-07'],
    intent: 'connect',
    spec: screen('connect', lineageNode(), lineageSources()),
    behavior:
      'Miura and Countach credits: three disputed Miura credits with notes, the consensus Countach credit, Bertone affiliation',
    verdict: 'pass',
    source: 'credits_for (Atelier fixture, ATL-L-03 shape)',
  },
  // Negatives: one per domain check rule. A single primary node failing its check cannot be repaired without
  // dropping the whole answer, so the pipeline falls back (reject) and reports the rule's code.
  {
    id: 'ATL-P-N01',
    fids: ['F-07'],
    intent: 'understand',
    spec: screen(
      'understand',
      profileNode(lp400, lp400Credit, ({ creditStatus: _, ...p }) => p),
      profileSources(lp400, lp400Credit),
    ),
    behavior: 'A credit line without its status is rejected',
    verdict: 'reject',
    codes: ['credit_without_status'],
    source: 'PRD v2 F-07 credit status (VehicleProfile check)',
  },
  {
    id: 'ATL-P-N02',
    fids: ['F-07'],
    intent: 'understand',
    spec: screen(
      'understand',
      profileNode(miura, miuraCredit, ({ creditNote: _, ...p }) => p),
      profileSources(miura, miuraCredit),
    ),
    behavior: 'The disputed Miura credit shown without saying why it is disputed is rejected',
    verdict: 'reject',
    codes: ['disputed_credit_without_note'],
    source: 'PRD v2 F-07 disputed credit (VehicleProfile check)',
  },
  {
    id: 'ATL-P-N03',
    fids: ['F-05'],
    intent: 'trace',
    spec: screen(
      'trace',
      timelineNode((e) => (e.id === 'ev-countach-concept' ? { sourceId: UNTRUSTED.id } : {})),
      timelineSources([UNTRUSTED]),
    ),
    behavior: 'The 1971 concept event cited to an untrusted forum page is rejected',
    verdict: 'reject',
    codes: ['event_without_tool_source'],
    source: 'PRD v2 F-05 cited events (GenerationTimeline check)',
  },
  {
    id: 'ATL-P-N04',
    fids: ['F-04'],
    intent: 'compare',
    spec: screen(
      'compare',
      comparisonNode((_, p) =>
        p.id === 'gap-countach-lp500s-length' ? { ...p, subjectId: 'countach-25th' } : p,
      ),
      comparisonSources(),
    ),
    behavior: 'A measure attached to a variant that is not a compared subject is rejected',
    verdict: 'reject',
    codes: ['unknown_subject'],
    source: 'hand-written (DesignComparison check)',
  },
  {
    id: 'ATL-P-N05',
    fids: ['F-04', 'F-03'],
    intent: 'compare',
    spec: screen(
      'compare',
      comparisonNode((_, p) => (p.id === 'gap-countach-lp500s-length' ? { ...p, value: 4140 } : p)),
      comparisonSources(),
    ),
    behavior: 'The LP500S length gap filled with the LP400 value (4140) is rejected',
    verdict: 'reject',
    codes: ['gap_mismatch'],
    source: 'PRD v2 §G gaps are never values (DesignComparison check)',
  },
  {
    id: 'ATL-P-N06',
    fids: ['F-04'],
    intent: 'compare',
    spec: screen(
      'compare',
      comparisonNode((_, p) =>
        p.id === 'm-lp400-front-overhang' ? { ...p, sourceRef: UNTRUSTED.id } : p,
      ),
      comparisonSources([UNTRUSTED]),
    ),
    behavior: 'An LP400 overhang value cited to an untrusted forum page is rejected',
    verdict: 'reject',
    codes: ['measure_without_tool_source'],
    source: 'PRD v2 F-04 measured values (DesignComparison check)',
  },
  {
    id: 'ATL-P-N07',
    fids: ['F-04'],
    intent: 'compare',
    spec: screen(
      'compare',
      comparisonNode((m, p) => (m.metric === 'wheelbase_to_length' ? { ...p, unit: 'mm' } : p)),
      comparisonSources(),
    ),
    behavior: 'The wheelbase-to-length ratio labelled in mm is rejected',
    verdict: 'reject',
    codes: ['unit_mismatch'],
    source: 'hand-written (DesignComparison check)',
  },
  {
    id: 'ATL-P-N08',
    fids: ['F-07'],
    intent: 'connect',
    spec: screen(
      'connect',
      lineageNode((e) => (e.id === 'cr-miura-gandini' ? { status: 'consensus' } : {})),
      lineageSources(),
    ),
    behavior: 'The Miura disputed_credit edge marked consensus is rejected',
    verdict: 'reject',
    codes: ['disputed_credit_status'],
    source: 'Stage B ATL-L-03 wrong answer (LineageList check)',
  },
  {
    id: 'ATL-P-N09',
    fids: ['F-07'],
    intent: 'connect',
    spec: screen(
      'connect',
      lineageNode((e) =>
        e.id === 'cr-countach-gandini'
          ? { status: 'disputed', note: 'Marked disputed with no disputed_credit relation.' }
          : {},
      ),
      lineageSources(),
    ),
    behavior: 'A documented_credit edge given status disputed is rejected (use disputed_credit)',
    verdict: 'reject',
    codes: ['documented_but_disputed'],
    source: 'hand-written (LineageList check)',
  },
  {
    id: 'ATL-P-N10',
    fids: ['F-07'],
    intent: 'connect',
    spec: screen(
      'connect',
      lineageNode((e) => (e.id === 'cr-miura-giugiaro' ? { note: undefined } : {})),
      lineageSources(),
    ),
    behavior: 'The disputed Giugiaro credit without its note is rejected',
    verdict: 'reject',
    codes: ['disputed_without_note'],
    source: 'PRD v2 F-07 disputed credit (LineageList check)',
  },
  {
    id: 'ATL-P-N11',
    fids: ['F-07'],
    intent: 'connect',
    spec: screen(
      'connect',
      lineageNode((e) => (e.id === 'aff-gandini-bertone' ? { sourceId: UNTRUSTED.id } : {})),
      lineageSources([UNTRUSTED]),
    ),
    behavior: 'The Gandini-Bertone affiliation cited to an untrusted forum page is rejected',
    verdict: 'reject',
    codes: ['edge_without_tool_source'],
    source: 'PRD v2 F-07 sourced edges (LineageList check)',
  },
];

export const pipelineCases = (): EvalCase[] =>
  DEFS.map((d) => ({
    caseId: d.id,
    project: 'atelier',
    fids: d.fids,
    intent: d.intent,
    mechanic: 'pipeline',
    stratum: d.verdict === 'pass' ? 'positive' : 'negative',
    agentCall: true,
    answerable: true,
    context: {},
    input: d.spec,
    expected: {
      behavior: d.behavior,
      verdict: d.verdict,
      ...(d.codes ? { codes: d.codes } : {}),
    },
    acceptableAlternatives: [],
    prohibited: [],
    stateAssertions: [],
    source: d.source,
  }));

export const staticCases = (): EvalCase[] =>
  JSON.parse(readFileSync(join(evalsDir, 'cases.json'), 'utf8')) as EvalCase[];

export const atelierCases = (): EvalCase[] => [...staticCases(), ...pipelineCases()];
