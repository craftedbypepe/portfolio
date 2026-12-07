// Forma domain contracts for the Stage B live harness (SIE-151): the plan fixture, registry extensions and
// deterministic tools. Geometry is the engine's job: the tools call the spatial engine for rooms, areas,
// validation and edit previews; the composer and the model never compute coordinates, areas or validity.
// Edits are previews only. Nothing here applies a proposal to a plan.
import { createHash } from 'node:crypto';
import { createRuntime, defineComponent, type SourceLookup, type Source } from '@portfolio/genui';
import { z } from 'zod';
import factsJson from '../data/facts.json' with { type: 'json' };
import { type Command, type EntityChange, preview } from './spatial/commands.js';
import { openingWorld } from './spatial/opening.js';
import {
  type Opening,
  type RoomLabel,
  type SpatialState,
  type Vec2,
  type Wall,
  deriveRooms,
  stableStringify,
  wallLength,
} from './spatial/state.js';
import { distPointSeg } from './spatial/topology.js';
import { validate } from './spatial/validate.js';

// ---------- fixture: original synthetic plans (Phase 4 fixture, unverified) ----------

const Vec2Schema = z.tuple([z.number(), z.number()]);
const ProvSchema = z.strictObject({
  source: z.enum(['detected', 'user', 'sketcher', 'cad', 'proposal']),
  confidence: z.number().min(0).max(1),
  ref: z.string().optional(),
});
const SpatialStateSchema = z.strictObject({
  schema: z.literal('forma.spatial/0.1'),
  revision: z.number().int().nonnegative(),
  units: z.literal('m'),
  scale: z.strictObject({
    confirmed: z.boolean(),
    method: z.enum(['dimension', 'area', 'sketcher', 'cad', 'none']),
    pxPerM: z.number().positive().optional(),
  }),
  levels: z.array(z.strictObject({ id: z.string(), elevation: z.number() })).min(1),
  walls: z.record(
    z.string(),
    z.strictObject({
      id: z.string(),
      a: Vec2Schema,
      b: Vec2Schema,
      thickness: z.number(),
      height: z.number(),
      level: z.string(),
      prov: ProvSchema,
    }),
  ),
  openings: z.record(
    z.string(),
    z.strictObject({
      id: z.string(),
      wallId: z.string(),
      kind: z.enum(['door', 'window']),
      offset: z.number(),
      width: z.number(),
      height: z.number(),
      sill: z.number(),
      prov: ProvSchema,
    }),
  ),
  labels: z.record(
    z.string(),
    z.strictObject({
      id: z.string(),
      name: z.string(),
      at: Vec2Schema,
      level: z.string(),
      prov: ProvSchema,
    }),
  ),
  constraints: z.strictObject({
    locked: z.record(
      z.string(),
      z.strictObject({
        id: z.string(),
        wallId: z.string(),
        length: z.number(),
        tolerance: z.number(),
      }),
    ),
  }),
});

export const PlanFixtureSetSchema = z.strictObject({
  note: z.string(),
  sources: z.array(
    z.strictObject({
      id: z.string().regex(/^src_[a-z0-9_]{1,40}$/),
      provider: z.string(),
      title: z.string(),
      licence: z.string(),
      retrievedAt: z.iso.date(),
    }),
  ),
  plans: z.array(
    z.strictObject({
      id: z.string().regex(/^[a-z0-9-]{1,40}$/),
      name: z.string(),
      sourceId: z.string(),
      state: SpatialStateSchema,
    }),
  ),
});

export interface Plan {
  id: string;
  name: string;
  sourceId: string;
  state: SpatialState;
}

const parsed = PlanFixtureSetSchema.parse(factsJson);
export const FACTS = {
  note: parsed.note,
  sources: parsed.sources,
  // The schema above mirrors SpatialState; the cast only bridges zod's `?: T | undefined` optionals.
  plans: parsed.plans as Plan[],
};
/** The engine's verdicts are cited as their own source, next to the plan they were computed on. */
export const ENGINE_SOURCE = 'src_fx_engine';

// ---------- registry extensions (PRD E.3 component names; text-first, no canvas in Phase 4) ----------

const isToolFact = (sources: SourceLookup, ref: string) => sources.get(ref)?.trust === 'tool_fact';
const untrusted = (path: string) => ({
  code: 'geometry_without_tool_source',
  path,
  msg: 'geometry must come from a tool_fact source',
});

/** PRD "Answer card" (F-29): every number is a value a deterministic tool returned, with its source. */
export const GeometryAnswer = defineComponent({
  type: 'GeometryAnswer',
  version: '0.1.0',
  description:
    'Answers a question about the plan with computed values only (areas, lengths, counts), each with its source.',
  useWhen: 'investigate: a grounded question about the plan.',
  avoidWhen: 'No tool returned the value, or the scale is not confirmed for a metric value.',
  role: 'primary',
  children: 'none',
  actions: ['select'],
  props: (c) =>
    z.strictObject({
      question: c.label,
      answer: c.text,
      values: z
        .array(
          z.strictObject({
            id: c.itemId,
            label: c.label,
            value: z.number().min(0).max(100_000),
            unit: z.enum(['m', 'm²', 'count']),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(12),
      areaBasis: z.enum(['centreline']).optional(),
      scaleConfirmed: z.boolean(),
    }),
  // F-29 / C.6 #7: no metric value without a confirmed scale; every value rests on a tool fact.
  check: (p, sources) => [
    ...p.values.flatMap((v, i) =>
      isToolFact(sources, v.sourceRef) ? [] : [untrusted(`values.${i}`)],
    ),
    ...(!p.scaleConfirmed && p.values.some((v) => v.unit !== 'count')
      ? [
          {
            code: 'metric_without_confirmed_scale',
            path: 'values',
            msg: 'metric values need a confirmed scale',
          },
        ]
      : []),
  ],
});

/** PRD RoomInspector (E.3, room selected): one derived room, its openings and the validator's findings. */
export const RoomInspector = defineComponent({
  type: 'RoomInspector',
  version: '0.1.0',
  description:
    'One room: centreline area, its doors and windows, and the validator findings that touch it.',
  useWhen: 'A room is selected or asked about.',
  avoidWhen: 'Several rooms match the request (use Clarify).',
  role: 'primary',
  children: 'none',
  actions: ['select'],
  props: (c) =>
    z.strictObject({
      roomId: c.itemId,
      name: c.label,
      area: z.number().min(0).max(100_000),
      areaBasis: z.enum(['centreline']),
      scaleConfirmed: z.boolean(),
      openings: z
        .array(
          z.strictObject({
            id: c.itemId,
            kind: z.enum(['door', 'window']),
            width: z.number().min(0).max(50),
            sourceRef: c.sourceRef,
          }),
        )
        .max(24),
      issues: z
        .array(
          z.strictObject({
            code: c.label,
            severity: z.enum(['error', 'warning']),
            message: c.text,
            sourceRef: c.sourceRef,
          }),
        )
        .max(12)
        .optional(),
      sourceRef: c.sourceRef,
    }),
  check: (p, sources) => (isToolFact(sources, p.sourceRef) ? [] : [untrusted('sourceRef')]),
});

/**
 * PRD GeometryProposal (F-30): the engine's verdict on a proposed edit, shown as a preview. It carries no apply
 * action: the host shows Apply only after the engine re-previews the same proposal on the current plan, so the
 * model can never offer to apply a rejected or stale edit.
 */
export const GeometryProposal = defineComponent({
  type: 'GeometryProposal',
  version: '0.1.0',
  description:
    'A proposed edit as the engine previewed it: preview (valid, not applied) or rejected with the reason.',
  useWhen: 'propose: the user asks for a change to the plan.',
  avoidWhen: 'The target of the edit is ambiguous (use Clarify).',
  role: 'primary',
  children: 'none',
  actions: [],
  props: (c) =>
    z.strictObject({
      proposalId: c.itemId,
      title: c.label,
      status: z.enum(['preview', 'rejected']),
      summary: c.text,
      reason: c.text.optional(),
      changes: z
        .array(z.strictObject({ id: c.itemId, description: c.label }))
        .min(1)
        .max(24)
        .optional(),
      roomAreas: z
        .array(
          z.strictObject({
            name: c.label,
            before: z.number().min(0).max(100_000).nullable(),
            after: z.number().min(0).max(100_000).nullable(),
          }),
        )
        .min(1)
        .max(12)
        .optional(),
      warnings: z
        .array(z.strictObject({ code: c.label, message: c.text }))
        .min(1)
        .max(12)
        .optional(),
      sourceRef: c.sourceRef,
    }),
  check: (p, sources) => [
    ...(isToolFact(sources, p.sourceRef) ? [] : [untrusted('sourceRef')]),
    ...(p.status === 'rejected' && !p.reason
      ? [{ code: 'rejected_without_reason', path: 'reason', msg: 'a rejection states its reason' }]
      : []),
  ],
});

export const FORMA_EXTENSIONS = [GeometryAnswer, RoomInspector, GeometryProposal];
export const formaRuntime = () =>
  createRuntime({
    extensions: FORMA_EXTENSIONS,
    internalRoute: /^\/forma(\/[a-z0-9-]{1,64}){0,4}$/,
  });

// ---------- deterministic tools over the engine ----------

export const toSource = (sourceId: string): Source => {
  const s = FACTS.sources.find((x) => x.id === sourceId);
  if (!s) throw new Error(`Unknown fixture source ${sourceId}`);
  return {
    id: s.id,
    tool: 'forma_engine',
    title: `${s.title} (Phase 4 fixture, unverified)`,
    retrievedAt: `${s.retrievedAt}T00:00:00Z`,
    trust: 'tool_fact',
    availability: 'available',
  };
};

export const getPlan = (planId: string): Plan | null =>
  FACTS.plans.find((p) => p.id === planId) ?? null;

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const level0 = (s: SpatialState) => s.levels[0]?.id ?? 'L0';
const norm = (x: string) => x.trim().toLowerCase();

/** Rooms as the engine derives them (planar faces of the wall graph), named by the label inside them. */
function rooms(plan: Plan) {
  return deriveRooms(plan.state, level0(plan.state)).map((r) => ({
    id: r.labelIds[0] ?? `room-${r.faceIndex}`,
    name: r.name ?? '(unnamed)',
    area: r2(r.area),
    polygon: r.polygon,
  }));
}

const onBoundary = (p: Vec2, poly: Vec2[]) =>
  poly.some((a, i) => distPointSeg(p, a, poly[(i + 1) % poly.length] ?? a).d < 1e-6);

function openingsOf(plan: Plan, poly: Vec2[]): Opening[] {
  return Object.values(plan.state.openings).filter((o) => {
    const w = plan.state.walls[o.wallId];
    return !!w && onBoundary(openingWorld(o, w).c, poly);
  });
}

const openingItem = (plan: Plan, o: Opening) => ({
  id: o.id,
  kind: o.kind,
  width: r3(o.width),
  wallId: o.wallId,
  sourceId: plan.sourceId,
});

/** The plan as the engine reads it: rooms with centreline areas, walls with lengths, openings with the rooms they serve. */
export function describePlan(planId: string) {
  const plan = getPlan(planId);
  if (!plan) return { error: `unknown plan ${planId}` };
  const rs = rooms(plan);
  const locked = Object.values(plan.state.constraints.locked);
  return {
    planId: plan.id,
    name: plan.name,
    scaleConfirmed: plan.state.scale.confirmed,
    areaBasis: 'centreline' as const,
    rooms: rs.map((r) => ({ id: r.id, name: r.name, area: r.area, sourceId: plan.sourceId })),
    walls: Object.values(plan.state.walls).map((w: Wall) => {
      const lock = locked.find((k) => k.wallId === w.id);
      return {
        id: w.id,
        length: r3(wallLength(w)),
        ...(lock ? { lockedLength: lock.length } : {}),
        sourceId: plan.sourceId,
      };
    }),
    openings: Object.values(plan.state.openings).map((o) => ({
      ...openingItem(plan, o),
      rooms: rs.filter((r) => openingsOf(plan, r.polygon).includes(o)).map((r) => r.name),
    })),
    sourceId: plan.sourceId,
  };
}

/** Rooms matching a name or id. Several matches mean the request is ambiguous; none is an answer too. */
export function roomDetails(planId: string, room: string) {
  const plan = getPlan(planId);
  if (!plan) return { error: `unknown plan ${planId}` };
  const q = norm(room);
  const issues = validate(plan.state);
  // Whole names or whole words only: "room" must not match "Bedroom" and "Bathroom".
  const matches = rooms(plan).filter(
    (r) => q && (norm(r.id) === q || norm(r.name) === q || norm(r.name).split(/\s+/).includes(q)),
  );
  return {
    planId: plan.id,
    matches: matches.map((r) => {
      const ops = openingsOf(plan, r.polygon);
      const touched = new Set([r.id, ...ops.map((o) => o.id)]);
      return {
        id: r.id,
        name: r.name,
        area: r.area,
        areaBasis: 'centreline' as const,
        scaleConfirmed: plan.state.scale.confirmed,
        openings: ops.map((o) => openingItem(plan, o)),
        issues: issues
          .filter((i) => i.ids.some((id) => touched.has(id)))
          .map((i) => ({
            code: i.code,
            severity: i.severity,
            message: i.message,
            sourceId: ENGINE_SOURCE,
          })),
        sourceId: plan.sourceId,
      };
    }),
  };
}

/** The validator's findings on the plan as it stands. Errors block an edit; warnings are review items. */
export function validatePlan(planId: string) {
  const plan = getPlan(planId);
  if (!plan) return { error: `unknown plan ${planId}` };
  const issues = validate(plan.state);
  return {
    planId: plan.id,
    errors: issues.filter((i) => i.severity === 'error').length,
    warnings: issues.filter((i) => i.severity === 'warning').length,
    issues: issues.map((i) => ({ ...i, sourceId: ENGINE_SOURCE })),
    sourceId: plan.sourceId,
  };
}

/**
 * Edits the model may propose, in user terms. The tool turns each into engine commands, so the model never
 * computes a coordinate: a wall length keeps one end fixed along the wall's own direction.
 */
export const EditSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('set_opening_width'),
    openingId: z.string().max(40),
    width: z.number().positive().max(10),
  }),
  z.strictObject({
    kind: z.literal('set_wall_length'),
    wallId: z.string().max(40),
    length: z.number().positive().max(100),
    keepEnd: z.enum(['a', 'b']).default('a'),
  }),
  z.strictObject({
    kind: z.literal('move_wall'),
    wallId: z.string().max(40),
    /** Displacement in metres, plan axes (x right, y down). */
    dx: z.number().min(-20).max(20),
    dy: z.number().min(-20).max(20),
  }),
  z.strictObject({
    kind: z.literal('rename_room'),
    roomId: z.string().max(40),
    name: z.string().min(1).max(60),
  }),
]);
export type Edit = z.infer<typeof EditSchema>;

function toCommands(s: SpatialState, e: Edit): Command[] | string {
  switch (e.kind) {
    case 'set_opening_width':
      return s.openings[e.openingId]
        ? [{ op: 'updateOpening', id: e.openingId, patch: { width: e.width } }]
        : `unknown opening ${e.openingId}`;
    case 'set_wall_length': {
      const w = s.walls[e.wallId];
      if (!w) return `unknown wall ${e.wallId}`;
      const [from, to] = e.keepEnd === 'a' ? [w.a, w.b] : [w.b, w.a];
      const L = wallLength(w);
      const end: Vec2 = [
        from[0] + ((to[0] - from[0]) / L) * e.length,
        from[1] + ((to[1] - from[1]) / L) * e.length,
      ];
      return [{ op: 'setWallEnd', id: e.wallId, end: e.keepEnd === 'a' ? 'b' : 'a', to: end }];
    }
    case 'move_wall':
      return s.walls[e.wallId]
        ? [{ op: 'moveWall', id: e.wallId, delta: [e.dx, e.dy] }]
        : `unknown wall ${e.wallId}`;
    case 'rename_room':
      return s.labels[e.roomId]
        ? [{ op: 'renameRoom', labelId: e.roomId, name: e.name }]
        : `unknown room ${e.roomId}`;
  }
}

function describeChange(ch: EntityChange): { id: string; description: string } {
  const b = ch.before as Record<string, unknown> | null;
  const a = ch.after as Record<string, unknown> | null;
  const what = { walls: 'Wall', openings: 'Opening', labels: 'Room label' }[ch.coll];
  if (!b) return { id: ch.id, description: `${what} ${ch.id} added` };
  if (!a) return { id: ch.id, description: `${what} ${ch.id} removed` };
  if (ch.coll === 'walls') {
    const [lb, la] = [r3(wallLength(b as unknown as Wall)), r3(wallLength(a as unknown as Wall))];
    return {
      id: ch.id,
      description: lb === la ? `Wall ${ch.id} moved` : `Wall ${ch.id} length ${lb} m → ${la} m`,
    };
  }
  if (ch.coll === 'openings' && b['width'] !== a['width'])
    return {
      id: ch.id,
      description: `Opening ${ch.id} width ${String(b['width'])} m → ${String(a['width'])} m`,
    };
  if (ch.coll === 'labels')
    return {
      id: ch.id,
      description: `Room ${ch.id} renamed "${(b as unknown as RoomLabel).name}" → "${(a as unknown as RoomLabel).name}"`,
    };
  return { id: ch.id, description: `${what} ${ch.id} moved` };
}

/**
 * F-30: previews one edit on a copy of the plan and returns the engine's verdict. The plan is never changed:
 * `appliedToPlan` is always false, and only the user can apply a preview.
 */
export function previewEdit(planId: string, edit: Edit) {
  const plan = getPlan(planId);
  if (!plan) return { error: `unknown plan ${planId}` };
  const proposalId = `pv-${createHash('sha256')
    .update(stableStringify({ planId, edit }))
    .digest('hex')
    .slice(0, 8)}`;
  const base = {
    planId: plan.id,
    proposalId,
    appliedToPlan: false as const,
    baseRevision: plan.state.revision,
    plan: { id: plan.id, name: plan.name, sourceId: plan.sourceId },
    sourceId: ENGINE_SOURCE,
  };
  const commands = toCommands(plan.state, edit);
  if (typeof commands === 'string')
    return { ...base, status: 'rejected' as const, reason: commands };
  const pv = preview(plan.state, { id: proposalId, title: edit.kind, commands, author: 'ai' });
  if (!pv.ok)
    return { ...base, status: 'rejected' as const, reason: pv.rejectedReason ?? 'rejected' };
  return {
    ...base,
    status: 'preview' as const,
    changes: pv.changes.map(describeChange),
    roomAreas: pv.summary.rooms
      .filter((r) => r.before !== r.after)
      .map((r) => ({
        name: r.name ?? '(unnamed)',
        before: r.before === null ? null : r2(r.before),
        after: r.after === null ? null : r2(r.after),
      })),
    newWarnings: pv.newWarnings.map((w) => ({ code: w.code, message: w.message })),
  };
}

const PlanId = z.string().min(1).max(40);
export const TOOLS = {
  describe_plan: {
    input: z.strictObject({ planId: PlanId }),
    run: ({ planId }: { planId: string }) => describePlan(planId),
  },
  room_details: {
    input: z.strictObject({ planId: PlanId, room: z.string().min(1).max(60) }),
    run: ({ planId, room }: { planId: string; room: string }) => roomDetails(planId, room),
  },
  validate_plan: {
    input: z.strictObject({ planId: PlanId }),
    run: ({ planId }: { planId: string }) => validatePlan(planId),
  },
  preview_edit: {
    input: z.strictObject({ planId: PlanId, edit: EditSchema }),
    run: ({ planId, edit }: { planId: string; edit: Edit }) => previewEdit(planId, edit),
  },
} as const;
