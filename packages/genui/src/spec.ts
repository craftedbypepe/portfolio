// UISpec wire format and validator (SF-02, SF-05). The wire format is a FLAT node list (adjacency by child ids),
// not a recursive tree: provider structured outputs reject recursive schemas, and flat nodes stream as
// independent units (SF-03). Validation is schema → per-component props → semantic cross-reference checks.
import { z } from 'zod';
import { LIMITS } from './limits.js';
import {
  allowsChild,
  type Availability,
  type Issue,
  type Registry,
  type SourceLookup,
  type Trust,
} from './registry.js';
import { Id, Label, SourceRef } from './text.js';

export const SCHEMA_VERSION = '1.0';

export interface UINode {
  id: string;
  type: string;
  props: Record<string, unknown>;
  children?: string[] | undefined;
}

export interface Source {
  id: string;
  /** Deterministic tool that produced the record. */
  tool: string;
  title: string;
  retrievedAt: string;
  trust: Trust;
  /** FE-08: a source whose value is null or a known gap may never back a reference or a fact. */
  availability: Availability;
  url?: string;
  /** Stable entity ids (e.g. Wikidata QID, ULAN) for ID-based matching (FE-01). */
  entityIds?: string[];
  /** Geographic scope of the fact (rubric rule 1, FE-04/05). */
  scope?: { country?: string; city?: string; radiusKm?: number };
  /** Period the value describes, e.g. a 2024 climate record vs 30-year normals (FE-04). */
  period?: { from: string; to: string };
}

export interface UIAction {
  id: string;
  kind: string;
  componentId: string;
  label: string;
  route?: string;
}

export interface UISpec {
  schemaVersion: typeof SCHEMA_VERSION;
  surfaceId: string;
  revision: number;
  intent: { label: string; confidence: 'high' | 'medium' | 'low' };
  root: string;
  nodes: UINode[];
  sources: Source[];
  actions: UIAction[];
}

export type ValidationResult = { ok: true; spec: UISpec } | { ok: false; issues: Issue[] };

const PartialDate = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/);

const buildSchemas = (registry: Registry) => {
  const source = z.strictObject({
    id: SourceRef,
    tool: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
    title: z.string().min(1).max(200),
    retrievedAt: z.iso.datetime(),
    trust: z.enum(['tool_fact', 'retrieved_untrusted', 'model_inference']),
    availability: z.enum(['available', 'null', 'gap']).default('available'),
    url: registry.ctx.url.optional(),
    entityIds: z.array(z.string().min(1).max(64)).max(12).optional(),
    scope: z
      .strictObject({
        country: z
          .string()
          .regex(/^[A-Z]{2}$/)
          .optional(),
        city: Label.optional(),
        radiusKm: z.number().positive().max(20_000).optional(),
      })
      .optional(),
    period: z.strictObject({ from: PartialDate, to: PartialDate }).optional(),
  });
  const action = z.strictObject({
    id: Id,
    kind: z.string().refine((k) => k in registry.actions, 'unknown_action_kind'),
    componentId: Id,
    label: z.string().min(1).max(60),
    route: registry.ctx.route.optional(),
  });
  const node = z.strictObject({
    id: Id,
    type: z.string().min(1).max(48),
    props: z.record(z.string(), z.unknown()),
    children: z.array(Id).max(LIMITS.maxChildren).optional(),
  });
  const header = z.strictObject({
    schemaVersion: z.literal(SCHEMA_VERSION),
    surfaceId: Id,
    revision: z.number().int().nonnegative(),
    intent: z.strictObject({
      label: z.string().min(1).max(80),
      confidence: z.enum(['high', 'medium', 'low']),
    }),
    root: Id,
  });
  const spec = header.extend({
    nodes: z.array(node).min(1).max(LIMITS.maxNodes),
    sources: z.array(source).max(LIMITS.maxSources),
    actions: z.array(action).max(LIMITS.maxActions),
  });
  return { source, action, node, header, spec };
};

const cache = new WeakMap<Registry, ReturnType<typeof buildSchemas>>();
/** Zod schemas for one registry (the URL allowlist and action kinds are registry-specific). */
export const schemasFor = (registry: Registry) => {
  let s = cache.get(registry);
  if (!s) cache.set(registry, (s = buildSchemas(registry)));
  return s;
};

export const zodIssues = (err: z.ZodError, prefix = ''): Issue[] =>
  err.issues.map((i) => ({
    code: i.code === 'custom' ? String(i.message) : i.code,
    path: [prefix, ...i.path.map(String)].filter(Boolean).join('.'),
    msg: i.message,
  }));

/** Validates one node's props against its registry entry. Unknown types are never accepted. */
export function validateNode(
  registry: Registry,
  node: { id: string; type: string; props: unknown },
  path = node.id,
): { ok: true; props: Record<string, unknown> } | { ok: false; issues: Issue[] } {
  const entry = registry.components.get(node.type);
  if (!entry)
    return {
      ok: false,
      issues: [{ code: 'unknown_component', path, msg: `"${node.type}" is not registered` }],
    };
  const parsed = entry.schema.safeParse(node.props);
  return parsed.success
    ? { ok: true, props: parsed.data as Record<string, unknown> }
    : { ok: false, issues: zodIssues(parsed.error, `${path}.props`) };
}

/** Every `sourceRef` string anywhere inside a value, with its path. */
export function collectSourceRefs(value: unknown, path = ''): { ref: string; path: string }[] {
  const out: { ref: string; path: string }[] = [];
  const walk = (v: unknown, p: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}.${i}`));
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        if (k === 'sourceRef' && typeof x === 'string') out.push({ ref: x, path: `${p}.${k}` });
        else walk(x, `${p}.${k}`);
      }
  };
  walk(value, path);
  return out;
}

export const sourceLookup = (
  sources: readonly Pick<Source, 'id' | 'trust' | 'availability'>[],
): SourceLookup => {
  const byId = new Map(sources.map((s) => [s.id, s]));
  return { get: (id) => byId.get(id) };
};

/** Cross-reference checks a schema alone cannot express. */
export function semanticIssues(registry: Registry, spec: UISpec): Issue[] {
  const issues: Issue[] = [];
  const byId = new Map<string, UINode>();
  for (const n of spec.nodes) {
    if (byId.has(n.id)) issues.push({ code: 'duplicate_id', path: n.id, msg: 'duplicate node id' });
    byId.set(n.id, n);
  }
  if (!byId.has(spec.root))
    issues.push({ code: 'missing_root', path: 'root', msg: `root ${spec.root} not found` });

  for (const n of spec.nodes) {
    const def = registry.components.get(n.type)?.def;
    for (const c of n.children ?? []) {
      const child = byId.get(c);
      if (!child)
        issues.push({
          code: 'dangling_child',
          path: `${n.id}.children`,
          msg: `child ${c} missing`,
        });
      else if (!def || !allowsChild(def, child.type))
        issues.push({
          code: 'child_not_allowed',
          path: `${n.id}.children`,
          msg: `${n.type} cannot contain ${child.type}`,
        });
    }
  }

  // Reachability, cycles, multiple parents, depth.
  const seen = new Set<string>();
  let maxDepth = 0;
  const walk = (id: string, depth: number, stack: Set<string>) => {
    if (stack.has(id)) return void issues.push({ code: 'cycle', path: id, msg: 'cycle in tree' });
    if (seen.has(id))
      return void issues.push({
        code: 'multi_parent',
        path: id,
        msg: 'node has more than one parent',
      });
    seen.add(id);
    maxDepth = Math.max(maxDepth, depth);
    const n = byId.get(id);
    if (!n) return;
    stack.add(id);
    for (const c of n.children ?? []) walk(c, depth + 1, stack);
    stack.delete(id);
  };
  if (byId.has(spec.root)) walk(spec.root, 1, new Set());
  if (maxDepth > LIMITS.maxDepth)
    issues.push({ code: 'too_deep', path: 'nodes', msg: `depth ${maxDepth} > ${LIMITS.maxDepth}` });
  for (const n of spec.nodes)
    if (!seen.has(n.id)) issues.push({ code: 'orphan', path: n.id, msg: 'unreachable node' });

  // Provenance: every reference resolves to an available source (FE-08), then component rules (SF-05).
  const sourceIds = new Set<string>();
  for (const s of spec.sources) {
    if (sourceIds.has(s.id))
      issues.push({ code: 'duplicate_source', path: s.id, msg: 'duplicate source id' });
    sourceIds.add(s.id);
  }
  const sources = sourceLookup(spec.sources);
  for (const n of spec.nodes) {
    for (const { ref, path } of collectSourceRefs(n.props, n.id)) {
      const s = sources.get(ref);
      if (!s) issues.push({ code: 'unresolved_source', path, msg: `${ref} is not in sources` });
      else if (s.availability !== 'available')
        issues.push({
          code: 'source_unavailable',
          path,
          msg: `${ref} has no value (${s.availability})`,
        });
    }
    const def = registry.components.get(n.type)?.def;
    for (const i of def?.check?.(n.props, sources) ?? [])
      issues.push({ ...i, path: `${n.id}.${i.path}` });
  }

  // Actions: unique, target exists, kind allowed on that component, routes only on navigation.
  const actionIds = new Set<string>();
  for (const a of spec.actions) {
    if (actionIds.has(a.id))
      issues.push({ code: 'duplicate_action_id', path: a.id, msg: 'duplicate action id' });
    actionIds.add(a.id);
    const target = byId.get(a.componentId);
    const def = target && registry.components.get(target.type)?.def;
    if (!target) issues.push({ code: 'action_target_missing', path: a.id, msg: a.componentId });
    else if (!def?.actions.includes(a.kind))
      issues.push({ code: 'action_not_allowed', path: a.id, msg: `${a.kind} on ${target.type}` });
    if (a.kind === 'navigate_internal' && !a.route)
      issues.push({ code: 'route_required', path: a.id, msg: 'navigate_internal needs a route' });
    if (a.kind !== 'navigate_internal' && a.route)
      issues.push({
        code: 'route_not_allowed',
        path: a.id,
        msg: 'only navigate_internal carries a route',
      });
  }
  return issues;
}

const sizeOf = (input: unknown): number =>
  typeof input === 'string' ? input.length : (JSON.stringify(input ?? null)?.length ?? 0);

/** Full validation: size, envelope, each node's props, then semantic checks. Never throws. */
export function validate(registry: Registry, input: unknown): ValidationResult {
  const bytes = sizeOf(input);
  if (bytes > LIMITS.maxBytes)
    return {
      ok: false,
      issues: [{ code: 'too_large', path: '', msg: `${bytes} bytes > ${LIMITS.maxBytes}` }],
    };
  const parsed = schemasFor(registry).spec.safeParse(input);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error) };
  const issues: Issue[] = [];
  const nodes: UINode[] = [];
  parsed.data.nodes.forEach((n, i) => {
    const r = validateNode(registry, n, `nodes.${i}`);
    if (r.ok) nodes.push({ ...n, props: r.props });
    else issues.push(...r.issues);
  });
  if (issues.length) return { ok: false, issues };
  const spec = { ...parsed.data, nodes } as UISpec;
  const sem = semanticIssues(registry, spec);
  return sem.length ? { ok: false, issues: sem } : { ok: true, spec };
}
