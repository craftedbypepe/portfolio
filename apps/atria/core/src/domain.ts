// Atria domain contracts for the Stage B live harness (SIE-151): fact schemas, registry extensions and
// deterministic tools over a synthetic Phase 4 fixture. Times, fares, subtotals and verdicts are computed here,
// never by the model (PRD v2 §E deterministic/AI split). Real sources (collections APIs, TfL, Open-Meteo, museum pages)
// are not used: they wait for the G1 commercial-use answers.
import { createRuntime, defineComponent, type Issue, type Source } from '@portfolio/genui';
import { z } from 'zod';
import factsJson from '../data/facts.json' with { type: 'json' };

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const FactStatus = z.enum(['VERIFIED', 'UNVERIFIED-SEARCH', 'CONFLICT', 'UNKNOWN']);

export const PlaceSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  area: z.string(),
  sourceId: z.string(),
});
export const MuseumSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  area: z.string(),
  interests: z.array(z.string()),
  /** F-02: general admission. The approved catalog is free-entry; `unknown` is never read as £0. */
  admission: z.strictObject({
    status: z.enum(['free', 'paid', 'unknown']),
    amount: z.number().min(0).nullable(),
  }),
  /** F-02: one span per day in the fixture; a status other than VERIFIED makes a plan UNVERIFIED. */
  hours: z.strictObject({
    open: HHMM,
    close: HHMM,
    lastEntry: HHMM,
    closedDates: z.array(z.iso.date()),
    status: FactStatus,
    checkedOn: z.iso.date(),
    sourceId: z.string(),
  }),
  sourceId: z.string(),
});
/** An undirected travel leg between two areas (F-07). Minutes exclude the buffer the engine adds. */
export const LegSchema = z.strictObject({
  id: z.string(),
  a: z.string(),
  b: z.string(),
  mode: z.enum(['tube', 'walk']),
  minutes: z.number().int().min(1),
  sourceId: z.string(),
});
export const FareTableSchema = z.strictObject({
  tube: z.strictObject({ offPeak: z.number().min(0), peak: z.number().min(0) }),
  walk: z.strictObject({ offPeak: z.number().min(0), peak: z.number().min(0) }),
  /** Mon–Fri only (F-07). */
  peakWindows: z.array(z.tuple([HHMM, HHMM])),
  /** PC-02: children up to this age travel free, at most this many per paying adult. */
  freeChildrenPerAdult: z.number().int().min(0),
  freeChildMaxAge: z.number().int().min(0),
  sourceId: z.string(),
});
export const FactSetSchema = z.strictObject({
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
  places: z.array(PlaceSchema),
  museums: z.array(MuseumSchema),
  legs: z.array(LegSchema),
  fares: FareTableSchema,
});
export type Place = z.infer<typeof PlaceSchema>;
export type Museum = z.infer<typeof MuseumSchema>;
export type Leg = z.infer<typeof LegSchema>;
export type FactSet = z.infer<typeof FactSetSchema>;

export const FACTS: FactSet = FactSetSchema.parse(factsJson);

// ---------- registry extensions (PRD v2 §E names; text-first, no map or images in Phase 4) ----------

/** One cost line as code computed it (PC-01): `unknown` has no amount and is never shown as £0. */
const costLine = (label: z.ZodType<string>) =>
  z.strictObject({
    amount: z.number().min(0).max(10_000).nullable(),
    status: z.enum(['known', 'up_to', 'unknown']),
    note: label.optional(),
  });
type CostLine = { amount: number | null; status: 'known' | 'up_to' | 'unknown' };
type Cost = { admission: CostLine; transport: CostLine; dayTotal: CostLine };
const costSchema = (label: z.ZodType<string>) =>
  z.strictObject({
    admission: costLine(label),
    transport: costLine(label),
    /** "For information": admission + transport, unknown if either part is. */
    dayTotal: costLine(label),
  });

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * PC-01 and F-04 subtotal rules: unknown ⇔ no amount; the day total is the sum, or unknown. `path` prefixes the
 * three lines; it is empty when they are top-level props (PlanConflict 0.2.0).
 */
export function costIssues(cost: Cost, path: string): Issue[] {
  const at = (name: string) => (path ? `${path}.${name}` : name);
  const issues: Issue[] = [];
  for (const [name, line] of Object.entries(cost))
    if ((line.status === 'unknown') !== (line.amount === null))
      issues.push({
        code: 'unknown_amount_mismatch',
        path: at(name),
        msg: 'an unknown line has no amount, and a known line needs one',
      });
  const { admission, transport, dayTotal } = cost;
  if (admission.status === 'unknown' || transport.status === 'unknown') {
    if (dayTotal.status !== 'unknown')
      issues.push({
        code: 'unknown_counted_as_known',
        path: at('dayTotal'),
        msg: 'the day total is unknown when a part is unknown',
      });
  } else if (
    dayTotal.amount !== null &&
    admission.amount !== null &&
    transport.amount !== null &&
    round2(admission.amount + transport.amount) !== round2(dayTotal.amount)
  )
    issues.push({
      code: 'total_mismatch',
      path: at('dayTotal'),
      msg: 'the day total must equal admission + transport',
    });
  return issues;
}

export const PlanOptions = defineComponent({
  type: 'PlanOptions',
  version: '0.1.0',
  description:
    'Two or three itinerary options, each with its validator verdict, timed stops and separate admission, transport and day-total cost lines (the BudgetBreakdown per card).',
  useWhen: 'Plan intent, once check_itinerary has returned VALID or UNVERIFIED results.',
  avoidWhen:
    'Every candidate is INVALID (use PlanConflict), or the start point or children’s ages are missing (use Clarify).',
  role: 'primary',
  children: 'none',
  actions: ['select', 'compare_add'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      budgetScope: z.enum(['combined', 'admission_only']),
      options: z
        .array(
          z.strictObject({
            id: c.itemId,
            label: c.label,
            stops: z
              .array(z.strictObject({ id: c.itemId, name: c.label, arrive: HHMM, leave: HHMM }))
              .min(1)
              .max(4),
            /** F-03: only VALID is "verified"; an INVALID plan is never an option. */
            verdict: z.enum(['VALID', 'UNVERIFIED']),
            cost: costSchema(c.label),
            budgetStatus: z.enum(['within', 'over', 'unknown']),
            warnings: z.array(c.label).min(1).max(4).optional(),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(3),
    }),
  check: (p, sources) =>
    p.options.flatMap((o, i) => [
      ...o.stops.flatMap((s, j): Issue[] => {
        // F-02/F-03/F-23: a rendered stop must be a recorded museum (not a generic place) with its exact
        // canonical name. Order and repeated visits are not judged here.
        const museum = FACTS.museums.find((m) => m.id === s.id);
        if (!museum)
          return [
            {
              code: 'unknown_museum_stop',
              path: `options.${i}.stops.${j}.id`,
              msg: 'a stop must be a recorded museum id',
            },
          ];
        return museum.name === s.name
          ? []
          : [
              {
                code: 'stop_name_mismatch',
                path: `options.${i}.stops.${j}.name`,
                msg: 'a stop name must match the recorded museum name',
              },
            ];
      }),
      ...costIssues(o.cost, `options.${i}.cost`),
      ...(o.budgetStatus === 'over'
        ? [
            {
              code: 'over_budget_option',
              path: `options.${i}`,
              msg: 'an over-budget plan is INVALID: show a PlanConflict',
            },
          ]
        : []),
      ...(sources.get(o.sourceRef)?.trust === 'tool_fact'
        ? []
        : [
            {
              code: 'cost_without_tool_source',
              path: `options.${i}.sourceRef`,
              msg: 'cost lines need a tool_fact source',
            },
          ]),
    ]),
});

export const ReplanDiff = defineComponent({
  type: 'ReplanDiff',
  version: '0.1.0',
  description:
    'What a replan changed: removed, added and retimed stops, locks kept, and the change per cost line.',
  useWhen: 'Adapt or optimise intent on a committed plan, from a replan result.',
  avoidWhen: 'No committed plan, or replan reported a conflict.',
  role: 'primary',
  children: 'none',
  actions: ['refine', 'select'],
  props: (c) => {
    const stop = z.strictObject({ id: c.itemId, name: c.label });
    return z.strictObject({
      title: c.label,
      removed: z.array(stop).max(4),
      added: z.array(stop).max(4),
      retimed: z
        .array(z.strictObject({ id: c.itemId, name: c.label, from: HHMM, to: HHMM }))
        .max(4)
        .optional(),
      locks: z
        .array(z.strictObject({ id: c.itemId, name: c.label, kind: z.enum(['slot', 'museum']) }))
        .max(4)
        .optional(),
      subtotals: z
        .array(
          z.strictObject({
            line: z.enum(['admission', 'transport', 'dayTotal']),
            before: costLine(c.label),
            after: costLine(c.label),
          }),
        )
        .min(1)
        .max(3),
      verdict: z.enum(['VALID', 'UNVERIFIED', 'INVALID']),
      sourceRef: c.sourceRef,
    });
  },
  // F-06: a replan never removes a locked stop and never moves a slot lock.
  check: (p) => {
    const locks = p.locks ?? [];
    return [
      ...p.removed
        .filter((s) => locks.some((l) => l.id === s.id))
        .map((s) => ({ code: 'lock_violated', path: 'removed', msg: `${s.id} is locked` })),
      ...(p.retimed ?? [])
        .filter((s) => locks.some((l) => l.id === s.id && l.kind === 'slot'))
        .map((s) => ({ code: 'slot_lock_moved', path: 'retimed', msg: `${s.id} has a slot lock` })),
    ];
  },
});

// 0.2.0 (SIE-113): budget and cost are flat top-level props. In Stage B (ATR-L-03, 2026-12-07) the model left a
// brace out inside the three-level `cost.admission.{…}` object, so the whole node was dropped.
export const PlanConflict = defineComponent({
  type: 'PlanConflict',
  version: '0.2.0',
  description:
    'Why no plan fits (e.g. the budget), naming each cost part as its own top-level line (admission, transport, dayTotal) next to budgetAmount and budgetScope, with two to four fixes the visitor can choose.',
  useWhen: 'check_itinerary returned INVALID, or a replan would break a lock.',
  avoidWhen: 'A VALID or UNVERIFIED option exists for the stated constraints.',
  role: 'primary',
  children: 'none',
  actions: ['clarify_answer'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      reason: c.text,
      budgetAmount: z.number().min(0).max(10_000),
      budgetScope: z.enum(['combined', 'admission_only']),
      admission: costLine(c.label),
      transport: costLine(c.label),
      /** "For information": admission + transport, unknown if either part is. */
      dayTotal: costLine(c.label),
      fixes: z
        .array(z.strictObject({ id: c.itemId, label: c.label }))
        .min(1)
        .max(4),
      sourceRef: c.sourceRef,
    }),
  check: ({ admission, transport, dayTotal }) => costIssues({ admission, transport, dayTotal }, ''),
});

export const ATRIA_EXTENSIONS = [PlanOptions, ReplanDiff, PlanConflict];
export const atriaRuntime = () =>
  createRuntime({
    extensions: ATRIA_EXTENSIONS,
    internalRoute: /^\/atria(\/[a-z0-9-]{1,64}){0,4}$/,
  });

// ---------- deterministic tools over the fact set ----------

export const toSource = (sourceId: string): Source => {
  const s = FACTS.sources.find((x) => x.id === sourceId);
  if (!s) throw new Error(`Unknown fixture source ${sourceId}`);
  return {
    id: s.id,
    tool: 'atria_facts',
    title: s.title,
    retrievedAt: `${s.retrievedAt}T00:00:00Z`,
    trust: 'tool_fact',
    availability: 'available',
  };
};

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const pounds = (n: number) => `£${n.toFixed(2)}`;

/** F-23 rule constants (PRD v2 §D). Visit length is the fixture's default, not a measured value. */
export const RULES = { visitMinutes: 90, minVisitMinutes: 45 } as const;
/** F-07: TfL minutes plus max(5 min, 15%) on public transport; none on walking legs. */
export const bufferMinutes = (leg: Leg) =>
  leg.mode === 'walk' ? 0 : Math.max(5, Math.ceil(leg.minutes * 0.15));

const getMuseum = (id: string) => FACTS.museums.find((m) => m.id === id) ?? null;
const areaOf = (id: string) =>
  FACTS.places.find((p) => p.id === id)?.area ?? getMuseum(id)?.area ?? null;
const legBetween = (x: string, y: string) =>
  FACTS.legs.find((l) => (l.a === x && l.b === y) || (l.a === y && l.b === x)) ?? null;
const isPeak = (date: string, depart: number) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return (
    day >= 1 &&
    day <= 5 &&
    FACTS.fares.peakWindows.some(([a, b]) => depart >= toMin(a) && depart < toMin(b))
  );
};

export function findMuseums(q: { query?: string; area?: string; interest?: string }) {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return FACTS.museums.filter(
    (m) =>
      (!q.query || norm(m.name).includes(norm(q.query)) || m.id === q.query) &&
      (!q.area || norm(m.area) === norm(q.area)) &&
      (!q.interest || m.interests.includes(norm(q.interest))),
  );
}

export function openingHours(museumId: string, date: string) {
  const m = getMuseum(museumId);
  if (!m)
    return { error: `unknown museum id "${museumId}"`, known: FACTS.museums.map((x) => x.id) };
  const { closedDates, ...hours } = m.hours;
  return { museumId, name: m.name, date, closed: closedDates.includes(date), ...hours };
}

export const ItineraryInput = z.strictObject({
  date: z.iso.date(),
  start: z.string().max(64),
  /** Defaults to the start (FE-10). */
  end: z.string().max(64).optional(),
  startTime: HHMM,
  endTime: HHMM.optional(),
  adults: z.number().int().min(1).max(6),
  /** Required: fares depend on them. Empty when no children travel. */
  childAges: z.array(z.number().int().min(0).max(17)).max(8),
  stops: z.array(z.string().max(64)).min(1).max(4),
  budgetGbp: z.number().min(0).max(1_000),
  budgetScope: z.enum(['combined', 'admission_only']),
});
export type ItineraryRequest = z.infer<typeof ItineraryInput>;

type CheckResult = 'pass' | 'fail' | 'unknown' | 'warn';
export interface Check {
  check: string;
  result: CheckResult;
  detail: string;
}
export type Verdict = 'VALID' | 'UNVERIFIED' | 'INVALID';

/**
 * F-23 validator and F-04 cost engine in one pass: timed legs and stops, a pass/fail/unknown per check, separate
 * admission and transport subtotals, the day total and the budget status. INVALID if any check fails, UNVERIFIED
 * if any is unknown. Deterministic: the same request always gives the same plan.
 */
export function checkItinerary(req: ItineraryRequest) {
  const unknownIds = [req.start, req.end ?? req.start, ...req.stops].filter((id) => !areaOf(id));
  if (unknownIds.length)
    return {
      error: `unknown place or museum id: ${unknownIds.join(', ')}`,
      knownStarts: FACTS.places.map((p) => p.id),
      knownMuseums: FACTS.museums.map((m) => m.id),
    };
  const checks: Check[] = [];
  const add = (check: string, result: CheckResult, detail: string) =>
    checks.push({ check, result, detail });
  const fares = FACTS.fares;
  const freeKids = req.childAges.filter((a) => a <= fares.freeChildMaxAge).length;
  const olderKids = req.childAges.length - freeKids;
  if (freeKids > req.adults * fares.freeChildrenPerAdult)
    add('child_limit', 'fail', `at most ${fares.freeChildrenPerAdult} free children per adult`);
  let transportPence = 0;
  const transportUnknown: string[] = [];
  if (olderKids)
    transportUnknown.push(`no child fare for ages over ${fares.freeChildMaxAge} in the fare table`);

  let t = toMin(req.startTime);
  let at = req.start;
  const legs: {
    from: string;
    to: string;
    mode: Leg['mode'];
    depart: string;
    arrive: string;
    minutes: number;
    fareEach: number;
    peak: boolean;
    sourceId: string;
  }[] = [];
  const travel = (to: string) => {
    const from = areaOf(at);
    const dest = areaOf(to);
    const leg = from && dest ? legBetween(from, dest) : null;
    if (!leg) {
      add('travel', 'unknown', `no recorded leg ${at} → ${to}`);
      transportUnknown.push(`no recorded leg ${at} → ${to}`);
    } else {
      const minutes = leg.minutes + bufferMinutes(leg);
      const peak = isPeak(req.date, t);
      const fareEach = peak ? fares[leg.mode].peak : fares[leg.mode].offPeak;
      transportPence += Math.round(fareEach * 100) * req.adults;
      legs.push({
        from: at,
        to,
        mode: leg.mode,
        depart: hhmm(t),
        arrive: hhmm(t + minutes),
        minutes,
        fareEach,
        peak,
        sourceId: leg.sourceId,
      });
      t += minutes;
    }
    at = to;
  };

  const stops: {
    museumId: string;
    name: string;
    arrive: string;
    leave: string;
    hoursStatus: Museum['hours']['status'];
    sourceId: string;
  }[] = [];
  let admissionPence = 0;
  let admissionUnknown = false;
  // Every id was resolved above, so no stop is dropped here.
  for (const m of req.stops.map(getMuseum).filter((x): x is Museum => x !== null)) {
    const id = m.id;
    travel(id);
    const h = m.hours;
    const enter = Math.max(t, toMin(h.open));
    const leave = Math.min(enter + RULES.visitMinutes, toMin(h.close));
    if (h.closedDates.includes(req.date)) add('closures', 'fail', `${m.name} is closed that day`);
    if (enter > toMin(h.lastEntry))
      add('last_entry', 'fail', `${m.name}: arrival ${hhmm(enter)} is after last entry`);
    else if (leave - enter < RULES.minVisitMinutes)
      add('visit_min', 'fail', `${m.name}: under ${RULES.minVisitMinutes} minutes`);
    if (h.status !== 'VERIFIED')
      add('hours', 'unknown', `${m.name}: hours ${h.status}, check before you go`);
    if (m.admission.status === 'unknown' || m.admission.amount === null) admissionUnknown = true;
    else
      admissionPence += Math.round(m.admission.amount * 100) * (req.adults + req.childAges.length);
    stops.push({
      museumId: id,
      name: m.name,
      arrive: hhmm(enter),
      leave: hhmm(leave),
      hoursStatus: h.status,
      sourceId: h.sourceId,
    });
    t = leave;
  }
  // FE-10: the return leg is required unless the visitor ends elsewhere; travel() marks a missing one unknown.
  travel(req.end ?? req.start);
  if (req.endTime && t > toMin(req.endTime))
    add('end_by', 'fail', `back at ${hhmm(t)}, after ${req.endTime}`);

  const line = (pence: number, unknown: string | null): CostLine & { note?: string } =>
    unknown
      ? { amount: null, status: 'unknown', note: unknown }
      : { amount: pence / 100, status: 'known' };
  const admission = line(admissionPence, admissionUnknown ? 'admission not recorded' : null);
  const transport = line(transportPence, transportUnknown[0] ?? null);
  const dayTotal =
    admission.amount === null || transport.amount === null
      ? ({ amount: null, status: 'unknown', note: 'a cost part is unknown' } as const)
      : line(admissionPence + transportPence, null);

  const counted = req.budgetScope === 'combined' ? dayTotal : admission;
  const budgetStatus =
    counted.amount === null ? 'unknown' : counted.amount <= req.budgetGbp ? 'within' : 'over';
  add(
    'budget',
    budgetStatus === 'within' ? 'pass' : budgetStatus === 'over' ? 'fail' : 'unknown',
    `${req.budgetScope === 'combined' ? 'admission + transport' : 'admission only'} against ${pounds(req.budgetGbp)}`,
  );
  if (transport.amount === null) add('fares', 'unknown', transport.note ?? 'unknown fare');

  const verdict: Verdict = checks.some((c) => c.result === 'fail')
    ? 'INVALID'
    : checks.some((c) => c.result === 'unknown')
      ? 'UNVERIFIED'
      : 'VALID';
  const text = (l: CostLine & { note?: string }) =>
    l.amount === null ? `unknown (${l.note})` : pounds(l.amount);
  return {
    planId: `plan-${req.stops.join('-')}`.slice(0, 64),
    verdict,
    stops,
    legs,
    checks,
    cost: { admission, transport, dayTotal, sourceId: fares.sourceId },
    budget: { amount: req.budgetGbp, scope: req.budgetScope, status: budgetStatus },
    /** F-04 cost text, rendered by code. */
    costText: `Admission: ${text(admission)}${admissionPence === 0 && !admissionUnknown ? ' (free entry)' : ''} | Transport: ${text(transport)} | Day total (for information): ${text(dayTotal)}`,
  };
}
export type ItineraryResult = Exclude<ReturnType<typeof checkItinerary>, { error: string }>;

export const ReplanInput = z.strictObject({
  plan: ItineraryInput,
  /** F-06: `slot` fixes museum and time; `museum` must stay, its time may move. */
  locks: z
    .array(z.strictObject({ museumId: z.string().max(64), kind: z.enum(['slot', 'museum']) }))
    .max(4),
  remove: z.string().max(64),
  add: z.string().max(64),
});
export type ReplanRequest = z.infer<typeof ReplanInput>;

/** F-06 swap: never removes a locked stop or moves a slot lock; returns the diff per stop and per cost line. */
export function replan(req: ReplanRequest) {
  const { plan, locks } = req;
  const name = (id: string) => getMuseum(id)?.name ?? id;
  if (!plan.stops.includes(req.remove))
    return { error: `${req.remove} is not in the plan`, stops: plan.stops };
  if (!getMuseum(req.add)) return { error: `unknown museum id "${req.add}"` };
  if (plan.stops.includes(req.add)) return { error: `${req.add} is already in the plan` };
  const lock = locks.find((l) => l.museumId === req.remove);
  if (lock)
    return {
      status: 'conflict' as const,
      reason: `${name(req.remove)} is locked (${lock.kind})`,
      options: [`Unlock ${name(req.remove)} and swap`, 'Keep the current plan'],
    };
  const before = checkItinerary(plan);
  const after = checkItinerary({
    ...plan,
    stops: plan.stops.map((s) => (s === req.remove ? req.add : s)),
  });
  if ('error' in before) return before;
  if ('error' in after) return after;
  const at = (r: ItineraryResult, id: string) => r.stops.find((s) => s.museumId === id);
  const moved = locks.filter(
    (l) => l.kind === 'slot' && at(before, l.museumId)?.arrive !== at(after, l.museumId)?.arrive,
  );
  if (moved.length)
    return {
      status: 'conflict' as const,
      reason: `the swap would move the slot lock on ${moved.map((l) => name(l.museumId)).join(', ')}`,
      options: ['Unlock the slot and swap', 'Keep the current plan'],
    };
  return {
    status: 'ok' as const,
    removed: [{ id: req.remove, name: name(req.remove) }],
    added: [{ id: req.add, name: name(req.add) }],
    retimed: after.stops.flatMap((s) => {
      const b = at(before, s.museumId);
      return b && b.arrive !== s.arrive
        ? [{ id: s.museumId, name: s.name, from: b.arrive, to: s.arrive }]
        : [];
    }),
    locksKept: locks.map((l) => ({ id: l.museumId, name: name(l.museumId), kind: l.kind })),
    subtotals: (['admission', 'transport', 'dayTotal'] as const).map((k) => ({
      line: k,
      before: before.cost[k],
      after: after.cost[k],
    })),
    verdictBefore: before.verdict,
    after,
  };
}

export const TOOLS = {
  find_museums: {
    input: z.strictObject({
      query: z.string().min(1).max(80).optional(),
      area: z.string().max(40).optional(),
      interest: z.string().max(40).optional(),
    }),
    run: (q: { query?: string; area?: string; interest?: string }) => findMuseums(q),
  },
  opening_hours: {
    input: z.strictObject({ museumId: z.string().max(64), date: z.iso.date() }),
    run: ({ museumId, date }: { museumId: string; date: string }) => openingHours(museumId, date),
  },
  check_itinerary: {
    input: ItineraryInput,
    run: (req: ItineraryRequest) => checkItinerary(req),
  },
  replan: {
    input: ReplanInput,
    run: (req: ReplanRequest) => replan(req),
  },
} as const;
