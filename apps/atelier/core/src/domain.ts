// Atelier domain contracts (Stage B live harness, SIE-151): fact schemas, registry extensions and deterministic
// tools. Facts come only from tools over the fact set; the composer and the model never invent them, and the
// model never computes geometry (PRD v2 §E): ratios are computed here.
import { createRuntime, defineComponent, type Source, type SourceLookup } from '@portfolio/genui';
import { normaliseName } from '@portfolio/evals';
import { z } from 'zod';
import factsJson from '../data/facts.json' with { type: 'json' };

/** F-07 edge types, named as in the PRD. */
export const EDGE_RELATIONS = [
  'documented_credit',
  'studio_affiliation',
  'collaboration',
  'influence_claimed',
  'visual_similarity_editorial',
  'disputed_credit',
] as const;
/** F-07 credit status shown in the UI: DISPUTED / SINGLE-SOURCE / CONSENSUS. */
export const CREDIT_STATUS = ['disputed', 'single_source', 'consensus'] as const;
/** F-05 typed events. */
export const EVENT_TYPES = [
  'concept_reveal',
  'debut',
  'production_start',
  'production_end',
] as const;
export const METRICS = [
  'length',
  'wheelbase',
  'height',
  'front_overhang',
  'rear_overhang',
  'wheelbase_to_length',
] as const;
/** `gap` = no value in the fact set: shown as a gap, never zero or estimated (F-03, §G). */
export const CONFIDENCE = ['high', 'medium', 'low', 'gap'] as const;

export const LineSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  maker: z.string(),
  sourceId: z.string(),
});
/** Records are keyed by Variant (PC-01): "Countach" alone is a model line with several variants. */
export const VehicleSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  model: z.string(),
  variant: z.string(),
  maker: z.string(),
  lineId: z.string(),
  years: z.string(),
  summary: z.string(),
  sourceId: z.string(),
});
export const EventSchema = z.strictObject({
  id: z.string(),
  lineId: z.string(),
  vehicleId: z.string(),
  date: z.string().regex(/^\d{4}$/),
  eventType: z.enum(EVENT_TYPES),
  label: z.string(),
  sourceId: z.string(),
});
export const PersonSchema = z.strictObject({
  id: z.string(),
  kind: z.enum(['designer', 'studio']),
  name: z.string(),
  dates: z.string(),
  sourceId: z.string(),
});
export const CreditSchema = z.strictObject({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  relation: z.enum(EDGE_RELATIONS),
  status: z.enum(CREDIT_STATUS),
  role: z.string(),
  note: z.string().optional(),
  sourceId: z.string(),
});
export const MeasurementSchema = z.strictObject({
  id: z.string(),
  vehicleId: z.string(),
  metric: z.enum(METRICS),
  value: z.number().positive(),
  unit: z.literal('mm'),
  method: z.enum(['cited_multi_source', 'cited_single_source', 'measured_cvs']),
  /** Short note on how the value was established; no copied prose. */
  evidence: z.string(),
  confidence: z.enum(['high', 'medium', 'low']),
  sourceId: z.string(),
});
const FactSetShape = z.strictObject({
  note: z.string(),
  sources: z.array(
    z.strictObject({
      id: z.string(),
      provider: z.string(),
      title: z.string().includes('Phase 4 fixture, unverified'),
      licence: z.string(),
      retrievedAt: z.iso.date(),
    }),
  ),
  lines: z.array(LineSchema),
  vehicles: z.array(VehicleSchema),
  events: z.array(EventSchema),
  people: z.array(PersonSchema),
  credits: z.array(CreditSchema),
  measurements: z.array(MeasurementSchema),
});

/**
 * Ingestion integrity (F-04, F-12/PC-08): IDs are non-blank and unique per collection, every sourceId resolves to a
 * source, vehicle/line/event/credit/measurement references resolve (credit ends may be people or vehicles), an event's
 * vehicle belongs to its line, and (vehicleId, metric) is unique so a measurement lookup is never ambiguous.
 */
export const FactSetSchema = FactSetShape.superRefine((facts, ctx) => {
  const collections = [
    'sources',
    'lines',
    'vehicles',
    'events',
    'people',
    'credits',
    'measurements',
  ] as const;
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path, message });
  const known = Object.fromEntries(
    collections.map((k) => [k, new Set<string>()] as const),
  ) as Record<(typeof collections)[number], Set<string>>;
  for (const key of collections) {
    facts[key].forEach((item, i) => {
      if (item.id.trim() === '') issue([key, i, 'id'], `Blank ${key} id`);
      else if (known[key].has(item.id)) issue([key, i, 'id'], `Duplicate ${key} id "${item.id}"`);
      known[key].add(item.id);
    });
  }
  for (const key of collections) {
    if (key === 'sources') continue;
    facts[key].forEach((item, i) => {
      if (!known.sources.has(item.sourceId))
        issue([key, i, 'sourceId'], `Unknown source "${item.sourceId}"`);
    });
  }
  const lineOf = new Map(facts.vehicles.map((v) => [v.id, v.lineId] as const));
  facts.vehicles.forEach((v, i) => {
    if (!known.lines.has(v.lineId)) issue(['vehicles', i, 'lineId'], `Unknown line "${v.lineId}"`);
  });
  facts.events.forEach((e, i) => {
    if (!known.lines.has(e.lineId)) issue(['events', i, 'lineId'], `Unknown line "${e.lineId}"`);
    if (!known.vehicles.has(e.vehicleId))
      issue(['events', i, 'vehicleId'], `Unknown vehicle "${e.vehicleId}"`);
    else if (known.lines.has(e.lineId) && lineOf.get(e.vehicleId) !== e.lineId)
      issue(
        ['events', i, 'vehicleId'],
        `Event vehicle "${e.vehicleId}" is not in line "${e.lineId}"`,
      );
  });
  facts.credits.forEach((c, i) => {
    for (const end of ['from', 'to'] as const)
      if (!known.people.has(c[end]) && !known.vehicles.has(c[end]))
        issue(['credits', i, end], `Unresolved credit endpoint "${c[end]}"`);
    // F-07: honest status and dispute note, matching the LineageList render checks.
    if (c.relation === 'disputed_credit' && c.status !== 'disputed')
      issue(['credits', i, 'status'], `A disputed_credit must have status "disputed"`);
    if (c.relation === 'documented_credit' && c.status === 'disputed')
      issue(['credits', i, 'status'], `A documented_credit must not have status "disputed"`);
    if (c.status === 'disputed' && (c.note ?? '').trim() === '')
      issue(['credits', i, 'note'], `A disputed credit needs a non-blank note`);
  });
  const metricKeys = new Set<string>();
  facts.measurements.forEach((m, i) => {
    if (!known.vehicles.has(m.vehicleId))
      issue(['measurements', i, 'vehicleId'], `Unknown vehicle "${m.vehicleId}"`);
    const key = JSON.stringify([m.vehicleId, m.metric]);
    if (metricKeys.has(key))
      issue(['measurements', i, 'metric'], `Duplicate measurement ${m.vehicleId}/${m.metric}`);
    metricKeys.add(key);
  });
});
export type Vehicle = z.infer<typeof VehicleSchema>;
export type Credit = z.infer<typeof CreditSchema>;
export type Measurement = z.infer<typeof MeasurementSchema>;
export type FactSet = z.infer<typeof FactSetSchema>;

export const FACTS: FactSet = FactSetSchema.parse(factsJson);

// ---------- registry extensions (text-first; no images or diagrams in this harness) ----------

const isToolFact = (sources: SourceLookup, ref: string) => sources.get(ref)?.trust === 'tool_fact';

const vehicleIdentityIssues = (
  p: { vehicleId: string; name: string; years: string; sourceRef: string },
  sources: SourceLookup,
): { code: string; path: string; msg: string }[] => {
  const issues: { code: string; path: string; msg: string }[] = [];
  const src = sources.get(p.sourceRef);
  const untrusted = src?.availability === 'available' && src.trust !== 'tool_fact';
  const trusted = src?.availability === 'available' && src.trust === 'tool_fact';
  if (untrusted)
    issues.push({
      code: 'vehicle_without_tool_source',
      path: 'sourceRef',
      msg: 'a vehicle profile needs a tool_fact source',
    });
  const recorded = FACTS.vehicles.find((v) => v.id === p.vehicleId);
  if (!recorded) {
    issues.push({
      code: 'unknown_vehicle',
      path: 'vehicleId',
      msg: 'vehicleId is not a recorded variant',
    });
    return issues;
  }
  const fields = [
    ['name', p.name, recorded.name],
    ['years', p.years, recorded.years],
    ['sourceRef', p.sourceRef, recorded.sourceId],
  ] as const;
  for (const [field, got, want] of fields)
    // A missing, unavailable or untrusted source is already rejected by the generic gate or above; skip only
    // its redundant sourceRef diagnostic.
    if (got !== want && !(field === 'sourceRef' && !trusted))
      issues.push({
        code: 'vehicle_profile_mismatch',
        path: field,
        msg: `vehicle ${field} must match the recorded variant`,
      });
  return issues;
};

export const VehicleProfile = defineComponent({
  type: 'VehicleProfile',
  version: '0.1.0',
  description:
    'One vehicle variant: years, short summary and its design credit with credit status.',
  useWhen: 'understand one named variant.',
  avoidWhen:
    'Several vehicles (use DesignComparison), or a model name with several variants (use Clarify).',
  role: 'primary',
  children: 'none',
  actions: ['select', 'compare_add', 'save'],
  props: (c) =>
    z.strictObject({
      vehicleId: c.itemId,
      name: c.label,
      years: c.label,
      summary: c.text,
      creditLine: c.label.optional(),
      creditStatus: z.enum(CREDIT_STATUS).optional(),
      creditNote: c.text.optional(),
      sourceRef: c.sourceRef,
    }),
  // F-03/F-12: vehicleId must be a recorded variant and name, years and sourceRef must repeat that record exactly.
  // A resolved, available source must be tool_fact; missing or unavailable sources stay with the generic gate.
  // summary, creditLine and creditNote stay free-form.
  // F-07: a credit always carries its status, and a disputed credit always shows the dispute.
  check: (p, sources) => [
    ...vehicleIdentityIssues(p, sources),
    ...(p.creditLine && !p.creditStatus
      ? [{ code: 'credit_without_status', path: 'creditStatus', msg: 'a credit needs its status' }]
      : []),
    ...(p.creditStatus === 'disputed' && !p.creditNote
      ? [
          {
            code: 'disputed_credit_without_note',
            path: 'creditNote',
            msg: 'a disputed credit must say why',
          },
        ]
      : []),
  ],
});

export const GenerationTimeline = defineComponent({
  type: 'GenerationTimeline',
  version: '0.1.0',
  description:
    'One model line over time: typed events (concept reveal, debut, production start or end), each cited.',
  useWhen: 'trace intent: how a line or model evolved.',
  avoidWhen: 'Two unrelated vehicles (use DesignComparison).',
  role: 'primary',
  children: 'none',
  actions: ['select', 'open_detail'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      events: z
        .array(
          z.strictObject({
            id: c.itemId,
            date: z.string().regex(/^\d{4}(-\d{2})?$/),
            eventType: z.enum(EVENT_TYPES),
            label: c.label,
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(24),
    }),
  // F-05/F-12: every milestone has a date, an event type and a source, and each event ID resolves to a recorded
  // FACTS.events entry whose date, eventType, label and sourceRef it repeats exactly. The title stays free-form.
  check: (p, sources) => {
    const seen = new Set<string>();
    return p.events.flatMap((e, i) => {
      const at = `events.${i}`;
      const trusted = isToolFact(sources, e.sourceRef);
      const issues: { code: string; path: string; msg: string }[] = trusted
        ? []
        : [
            {
              code: 'event_without_tool_source',
              path: at,
              msg: 'timeline events need a tool_fact source',
            },
          ];
      if (seen.has(e.id))
        issues.push({
          code: 'duplicate_timeline_event',
          path: `${at}.id`,
          msg: 'a timeline event may appear only once',
        });
      seen.add(e.id);
      const recorded = FACTS.events.find((r) => r.id === e.id);
      if (!recorded) {
        issues.push({
          code: 'unknown_timeline_event',
          path: `${at}.id`,
          msg: 'timeline event id is not a recorded event',
        });
        return issues;
      }
      const fields = [
        ['date', e.date, recorded.date],
        ['eventType', e.eventType, recorded.eventType],
        ['label', e.label, recorded.label],
        ['sourceRef', e.sourceRef, recorded.sourceId],
      ] as const;
      for (const [field, got, want] of fields)
        // An untrusted or unavailable source is already rejected above; skip only its redundant sourceRef diagnostic.
        if (got !== want && !(field === 'sourceRef' && !trusted))
          issues.push({
            code: 'timeline_event_mismatch',
            path: `${at}.${field}`,
            msg: `timeline event ${field} must match the recorded event`,
          });
      return issues;
    });
  },
});

export const DesignComparison = defineComponent({
  type: 'DesignComparison',
  version: '0.1.0',
  description:
    'Two to four variants side by side on measured dimensions and ratios, each value with its confidence; a missing value is a gap. The measures are the table alternative; summary is the "biggest differences" sentence.',
  useWhen: 'compare intent: two to four named variants.',
  avoidWhen: 'One vehicle, or one line over time (use GenerationTimeline).',
  role: 'primary',
  children: 'none',
  actions: ['compare_add', 'select', 'refine'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      subjects: z
        .array(z.strictObject({ id: c.itemId, label: c.label }))
        .min(2)
        .max(4),
      measures: z
        .array(
          z.strictObject({
            id: c.itemId,
            subjectId: c.itemId,
            metric: z.enum(METRICS),
            value: z.number().positive().optional(),
            unit: z.enum(['mm', 'ratio']),
            confidence: z.enum(CONFIDENCE),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(24),
      summary: c.text,
    }),
  check: (p, sources) => {
    const subjects = new Set(p.subjects.map((s) => s.id));
    const seenSubjects = new Set<string>();
    // F-02/F-04: every subject is an exact, known vehicle variant (not a person, studio or invented id), once.
    const subjectIssues = p.subjects.flatMap((s, i) => {
      const path = `subjects.${i}.id`;
      const duplicate = seenSubjects.has(s.id);
      seenSubjects.add(s.id);
      return [
        ...(getVehicle(s.id) === null
          ? [
              {
                code: 'unknown_comparison_subject',
                path,
                msg: 'subject id must be an exact known vehicle id',
              },
            ]
          : []),
        ...(duplicate
          ? [
              {
                code: 'duplicate_comparison_subject',
                path,
                msg: 'each compared variant may appear only once',
              },
            ]
          : []),
      ];
    });
    // One row per (subjectId, metric), gaps included, so a variant never shows two answers for one metric.
    const seenPairs = new Set<string>();
    const measureIssues = p.measures.flatMap((m, i) => {
      const path = `measures.${i}`;
      const pair = JSON.stringify([m.subjectId, m.metric]);
      const duplicatePair = seenPairs.has(pair);
      seenPairs.add(pair);
      return [
        ...(duplicatePair
          ? [
              {
                code: 'duplicate_measure',
                path,
                msg: 'each subject and metric pair may appear only once, gaps included',
              },
            ]
          : []),
        ...(subjects.has(m.subjectId)
          ? []
          : [{ code: 'unknown_subject', path, msg: 'subjectId must be one of the subjects' }]),
        // §G: a gap is never shown as a number, and a number is never shown as a gap.
        ...((m.confidence === 'gap') === (m.value !== undefined)
          ? [{ code: 'gap_mismatch', path, msg: 'a gap has no value; a value is not a gap' }]
          : []),
        ...(m.value !== undefined && !isToolFact(sources, m.sourceRef)
          ? [{ code: 'measure_without_tool_source', path, msg: 'values need a tool_fact source' }]
          : []),
        ...((m.metric === 'wheelbase_to_length') !== (m.unit === 'ratio')
          ? [{ code: 'unit_mismatch', path, msg: 'ratios use unit "ratio"; lengths use "mm"' }]
          : []),
      ];
    });
    return [...subjectIssues, ...measureIssues];
  },
});

export const LineageList = defineComponent({
  type: 'LineageList',
  version: '0.1.0',
  description:
    'Designer and studio connections as a list of typed edges with credit status (text alternative to InfluenceGraph). A disputed credit always shows its dispute note.',
  useWhen: 'connect intent: who designed these, people and studio relations.',
  avoidWhen: 'No credit or relation records.',
  role: 'primary',
  children: 'none',
  actions: ['select'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      edges: z
        .array(
          z.strictObject({
            id: c.itemId,
            from: c.label,
            to: c.label,
            relation: z.enum(EDGE_RELATIONS),
            status: z.enum(CREDIT_STATUS),
            role: c.label.optional(),
            note: c.text.optional(),
            sourceRef: c.sourceRef,
          }),
        )
        .max(24),
      emptyText: c.text.optional(),
    }),
  // F-07: every edge has a source; a disputed credit says so and explains why.
  check: (p, sources) =>
    p.edges.flatMap((e, i) => {
      const path = `edges.${i}`;
      return [
        ...(e.relation === 'disputed_credit' && e.status !== 'disputed'
          ? [
              {
                code: 'disputed_credit_status',
                path,
                msg: 'a disputed_credit edge has status disputed',
              },
            ]
          : []),
        ...(e.relation === 'documented_credit' && e.status === 'disputed'
          ? [
              {
                code: 'documented_but_disputed',
                path,
                msg: 'use disputed_credit for a disputed credit',
              },
            ]
          : []),
        ...(e.status === 'disputed' && !e.note
          ? [{ code: 'disputed_without_note', path, msg: 'a disputed credit must say why' }]
          : []),
        ...(!isToolFact(sources, e.sourceRef)
          ? [{ code: 'edge_without_tool_source', path, msg: 'edges need a tool_fact source' }]
          : []),
      ];
    }),
});

export const ATELIER_EXTENSIONS = [
  VehicleProfile,
  GenerationTimeline,
  DesignComparison,
  LineageList,
];
export const atelierRuntime = () =>
  createRuntime({
    extensions: ATELIER_EXTENSIONS,
    internalRoute: /^\/atelier(\/[a-z0-9-]{1,64}){0,4}$/,
  });

// ---------- deterministic tools over the fact set ----------

export const toSource = (sourceId: string): Source => {
  const s = FACTS.sources.find((x) => x.id === sourceId);
  if (!s) throw new Error(`Unknown fixture source ${sourceId}`);
  return {
    id: s.id,
    tool: 'atelier_facts',
    title: s.title,
    retrievedAt: `${s.retrievedAt}T00:00:00Z`,
    trust: 'tool_fact',
    availability: 'available',
  };
};

const STOP = new Set(['the', 'a', 'an']);
const tokens = (s: string) =>
  normaliseName(s)
    .split(' ')
    .filter((t) => t && !STOP.has(t));

/**
 * FE-01: every query word must appear in the vehicle's name. "Countach" matches every Countach variant (the
 * caller must clarify); "Countach LP400" matches one.
 */
export function findVehicles(query: string): Vehicle[] {
  const q = tokens(query);
  if (!q.length) return [];
  return FACTS.vehicles.filter((v) => {
    const name = new Set(tokens(`${v.name} ${v.model} ${v.variant}`));
    return q.every((t) => name.has(t));
  });
}

export const getVehicle = (id: string) => FACTS.vehicles.find((v) => v.id === id) ?? null;

const nameOf = (id: string) =>
  FACTS.people.find((p) => p.id === id)?.name ?? getVehicle(id)?.name ?? id;

/** A line's typed events in date order. Matches the line name or maker. */
export function lineTimeline(query: string) {
  const q = tokens(query);
  const line = FACTS.lines.find((l) => {
    const name = new Set(tokens(`${l.name} ${l.maker}`));
    return q.length > 0 && q.every((t) => name.has(t));
  });
  if (!line) return null;
  return {
    line,
    events: FACTS.events
      .filter((e) => e.lineId === line.id)
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

const LENGTHS = ['length', 'wheelbase', 'height', 'front_overhang', 'rear_overhang'] as const;
const RANK = { high: 3, medium: 2, low: 1 } as const;

const MIN_COMPARE = 2;
const MAX_COMPARE = 4;

/**
 * F-04 input check, shared by the compare_proportions tool and direct callers: 2-4 distinct, known variant ids.
 * Throws a descriptive error before any result is built; returns the vehicles in the requested order.
 */
function validateComparisonIds(ids: readonly string[]): Vehicle[] {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))
    throw new Error('compare_proportions: ids must be an array of variant id strings');
  if (ids.length < MIN_COMPARE || ids.length > MAX_COMPARE)
    throw new Error(
      `compare_proportions: requires ${MIN_COMPARE}-${MAX_COMPARE} variant ids, received ${ids.length}`,
    );
  const duplicates = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (duplicates.length)
    throw new Error(`compare_proportions: duplicate variant ids: ${duplicates.join(', ')}`);
  const unknown = ids.filter((id) => getVehicle(id) === null);
  if (unknown.length)
    throw new Error(`compare_proportions: unknown variant ids: ${unknown.join(', ')}`);
  return ids.map((id) => getVehicle(id) as Vehicle);
}

/**
 * F-04: measured dimensions per variant plus the wheelbase/length ratio, computed here (never by the model).
 * A metric with no value comes back as a gap.
 */
export function compareProportions(ids: readonly string[]) {
  const vehicles = validateComparisonIds(ids);
  return {
    subjects: vehicles.map((v) => ({ id: v.id, name: v.name, sourceId: v.sourceId })),
    measures: vehicles.flatMap((v) => {
      const of = (metric: (typeof LENGTHS)[number]) =>
        FACTS.measurements.find((m) => m.vehicleId === v.id && m.metric === metric);
      const rows = LENGTHS.map((metric) => {
        const m = of(metric);
        return m
          ? {
              id: m.id,
              vehicleId: v.id,
              metric,
              value: m.value,
              unit: 'mm' as const,
              confidence: m.confidence,
              method: m.method,
              evidence: m.evidence,
              sourceId: m.sourceId,
            }
          : {
              id: `gap-${v.id}-${metric}`,
              vehicleId: v.id,
              metric,
              unit: 'mm' as const,
              confidence: 'gap' as const,
              sourceId: v.sourceId,
            };
      });
      const len = of('length');
      const wb = of('wheelbase');
      const ratio =
        len && wb
          ? {
              id: `ratio-${v.id}-wb-l`,
              vehicleId: v.id,
              metric: 'wheelbase_to_length' as const,
              value: Math.round((wb.value / len.value) * 1000) / 1000,
              unit: 'ratio' as const,
              confidence:
                RANK[wb.confidence] < RANK[len.confidence] ? wb.confidence : len.confidence,
              method: 'computed from cited wheelbase and length',
              sourceId: len.sourceId,
            }
          : null;
      return ratio ? [...rows, ratio] : rows;
    }),
  };
}

const MIN_CREDIT_IDS = 1;
const MAX_CREDIT_IDS = 4;

/**
 * F-07 input check, shared by the credits_for tool and direct callers: 1-4 distinct, exact, known vehicle ids.
 * Person and studio ids are known facts but not vehicles, so they are rejected too. Throws a descriptive error
 * before any filtering, so an unknown id is never confused with a known vehicle that has no credits.
 */
function validateCreditIds(ids: readonly string[]): readonly string[] {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))
    throw new Error('credits_for: ids must be an array of vehicle id strings');
  if (ids.length < MIN_CREDIT_IDS || ids.length > MAX_CREDIT_IDS)
    throw new Error(
      `credits_for: requires ${MIN_CREDIT_IDS}-${MAX_CREDIT_IDS} vehicle ids, received ${ids.length}`,
    );
  const duplicates = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (duplicates.length)
    throw new Error(`credits_for: duplicate vehicle ids: ${duplicates.join(', ')}`);
  const unknown = ids.filter((id) => getVehicle(id) === null);
  if (unknown.length) throw new Error(`credits_for: unknown vehicle ids: ${unknown.join(', ')}`);
  return ids;
}

/** F-07: credit edges for the given vehicles, plus studio affiliations of the people credited. */
export function creditsFor(ids: readonly string[]) {
  const valid = validateCreditIds(ids);
  const credits = FACTS.credits.filter((c) => valid.includes(c.to));
  const people = new Set(credits.map((c) => c.from));
  const affiliations = FACTS.credits.filter(
    (c) => c.relation === 'studio_affiliation' && people.has(c.from),
  );
  return [...credits, ...affiliations].map((c) => ({
    ...c,
    from: nameOf(c.from),
    to: nameOf(c.to),
    fromId: c.from,
    toId: c.to,
  }));
}

const Ids = z.array(z.string().max(64)).min(1).max(4);

/** F-04 at the schema boundary: 2-4 ids, distinct and known. `compareProportions` keeps its own guard. */
const ComparisonIds = Ids.min(MIN_COMPARE).superRefine((ids, ctx) => {
  const seen = new Set<string>();
  ids.forEach((id, i) => {
    if (seen.has(id))
      ctx.addIssue({ code: 'custom', path: [i], message: `Duplicate variant id "${id}"` });
    seen.add(id);
    if (getVehicle(id) === null)
      ctx.addIssue({ code: 'custom', path: [i], message: `Unknown variant id "${id}"` });
  });
});

/** F-07 at the schema boundary: 1-4 ids, distinct and known vehicles. `creditsFor` keeps its own guard. */
const CreditIds = Ids.min(MIN_CREDIT_IDS).superRefine((ids, ctx) => {
  const seen = new Set<string>();
  ids.forEach((id, i) => {
    if (seen.has(id))
      ctx.addIssue({ code: 'custom', path: [i], message: `Duplicate vehicle id "${id}"` });
    seen.add(id);
    if (getVehicle(id) === null)
      ctx.addIssue({ code: 'custom', path: [i], message: `Unknown vehicle id "${id}"` });
  });
});

export const TOOLS = {
  find_vehicles: {
    input: z.strictObject({ query: z.string().min(1).max(80) }),
    run: ({ query }: { query: string }) => findVehicles(query),
  },
  get_vehicle: {
    input: z.strictObject({ id: z.string().max(64) }),
    run: ({ id }: { id: string }) => getVehicle(id),
  },
  line_timeline: {
    input: z.strictObject({ query: z.string().min(1).max(80) }),
    run: ({ query }: { query: string }) => lineTimeline(query),
  },
  compare_proportions: {
    input: z.strictObject({ ids: ComparisonIds }),
    run: ({ ids }: { ids: string[] }) => compareProportions(ids),
  },
  credits_for: {
    input: z.strictObject({ ids: CreditIds }),
    run: ({ ids }: { ids: string[] }) => creditsFor(ids),
  },
} as const;
