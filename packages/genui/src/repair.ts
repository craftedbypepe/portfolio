// Bounded deterministic repair and fallback (SF-02). Repairs only REMOVE, TRUNCATE, COERCE a numeric string or
// DOWNGRADE a label. They never invent facts, URLs, sources or actions. At most two passes; if repair would drop
// too much primary content the pipeline falls back and keeps the previous surface.
import { LIMITS, REPAIR } from './limits.js';
import type { Issue, Registry, RepairContext } from './registry.js';
import {
  SCHEMA_VERSION,
  schemasFor,
  sourceLookup,
  validate,
  validateNode,
  type UISpec,
} from './spec.js';

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

export type Outcome = 'pass' | 'repair' | 'fallback';

export interface PipelineResult {
  outcome: Outcome;
  /** What to render: the valid or repaired spec, the previous surface, or a safe text fallback. */
  spec: UISpec;
  firstPassIssues: Issue[];
  repairs: string[];
  reason?: string;
  /** True when the fallback kept the user's previous surface. */
  retainedPrevious: boolean;
}

const primaryCount = (registry: Registry, nodes: Json[]) =>
  nodes.filter((n) => registry.components.get(String(n['type']))?.def.role === 'primary').length;

/** One repair pass over an unvalidated spec. Returns a new object; the input is not mutated. */
export function repair(
  registry: Registry,
  input: unknown,
): { spec: unknown; applied: string[]; dropRatio: number } {
  const applied: string[] = [];
  if (!isObj(input) || !Array.isArray(input['nodes']))
    return { spec: input, applied, dropRatio: 1 };
  const s = structuredClone(input) as Json & {
    nodes: Json[];
    actions?: unknown[];
    sources?: unknown;
    root?: unknown;
  };
  const originalPrimaries = primaryCount(registry, s.nodes.filter(isObj));

  // Sources: keep only schema-valid ones, so references to malformed sources stop resolving. Never add any.
  const sourceSchema = schemasFor(registry).source;
  const sources = (Array.isArray(s.sources) ? s.sources : []).filter(
    (x) => sourceSchema.safeParse(x).success,
  ) as Json[];
  if (Array.isArray(s.sources) && sources.length !== s.sources.length)
    applied.push(`drop_invalid_sources×${s.sources.length - sources.length}`);
  s.sources = sources;
  const lookup = sourceLookup(sources.map((x) => sourceSchema.parse(x)));
  const ctx: RepairContext = { get: lookup.get, isAllowedUrl: registry.isAllowedUrl };
  const usable = (ref: unknown) =>
    typeof ref === 'string' && lookup.get(ref)?.availability === 'available';

  // 1. Unknown component types can never be rendered.
  const before = s.nodes.length;
  s.nodes = s.nodes.filter((n) => isObj(n) && registry.components.has(String(n['type'])));
  if (s.nodes.length !== before) applied.push(`drop_unknown_type×${before - s.nodes.length}`);

  for (const n of s.nodes) {
    const props = isObj(n['props']) ? n['props'] : (n['props'] = {});
    const def = registry.components.get(String(n['type']))?.def;
    if (!def) continue;
    // 2. Per-component conservative repairs (disallowed images, numeric strings, fact labels).
    applied.push(...(def.repair?.(props, ctx) ?? []));
    // 3. Truncate over-long item arrays and children.
    for (const [key, v] of Object.entries(props))
      if (Array.isArray(v) && v.length > LIMITS.maxItems) {
        props[key] = v.slice(0, LIMITS.maxItems);
        applied.push(`truncate_${key}`);
      }
    if (Array.isArray(n['children']) && n['children'].length > LIMITS.maxChildren) {
      n['children'] = n['children'].slice(0, LIMITS.maxChildren);
      applied.push('truncate_children');
    }
    // 4. Drop sourced items whose source is missing or has no value (never invent a source).
    for (const [key, v] of Object.entries(props))
      if (Array.isArray(v) && v.some((x) => isObj(x) && 'sourceRef' in x)) {
        const kept = v.filter((x) => !isObj(x) || !('sourceRef' in x) || usable(x['sourceRef']));
        if (kept.length !== v.length) {
          props[key] = kept;
          applied.push(`drop_unsourced_${key}×${v.length - kept.length}`);
        }
      }
    // An optional top-level reference that doesn't resolve is removed; a required one fails step 6.
    if ('sourceRef' in props && !usable(props['sourceRef']) && n['type'] !== 'SourceReference') {
      delete props['sourceRef'];
      applied.push('drop_unresolved_source_ref');
      applied.push(...(def.repair?.(props, ctx) ?? []));
    }
  }
  // 5. A SourceReference to a missing, null or gap source is removed (FE-08).
  const b5 = s.nodes.length;
  s.nodes = s.nodes.filter(
    (n) => n['type'] !== 'SourceReference' || usable((n['props'] as Json)['sourceRef']),
  );
  if (s.nodes.length !== b5)
    applied.push(`drop_unavailable_source_reference×${b5 - s.nodes.length}`);

  // 6. Drop nodes that still fail their own schema.
  const b6 = s.nodes.length;
  s.nodes = s.nodes.filter(
    (n) => schemasFor(registry).node.safeParse(n).success && validateNode(registry, n as never).ok,
  );
  if (s.nodes.length !== b6) applied.push(`drop_invalid_nodes×${b6 - s.nodes.length}`);

  // 7. Children must exist and be allowed; actions must be declared on an existing component.
  const ids = new Map(s.nodes.map((n) => [String(n['id']), n]));
  for (const n of s.nodes)
    if (Array.isArray(n['children'])) {
      const def = registry.components.get(String(n['type']))?.def;
      const kept = n['children'].filter((c) => {
        const child = ids.get(String(c));
        if (!def) return false;
        return (
          child &&
          (def.children === 'any' ||
            (Array.isArray(def.children) && def.children.includes(String(child['type']))))
        );
      });
      if (kept.length !== n['children'].length) applied.push('drop_bad_children');
      n['children'] = kept;
    }
  if (Array.isArray(s.actions)) {
    const actionSchema = schemasFor(registry).action;
    const b = s.actions.length;
    const seen = new Set<string>();
    s.actions = s.actions.filter((a) => {
      if (!actionSchema.safeParse(a).success) return false;
      const act = a as Json;
      const target = ids.get(String(act['componentId']));
      const def = target && registry.components.get(String(target['type']))?.def;
      const ok =
        !!def?.actions.includes(String(act['kind'])) &&
        (act['kind'] === 'navigate_internal') === (typeof act['route'] === 'string') &&
        !seen.has(String(act['id']));
      seen.add(String(act['id']));
      return ok;
    });
    if (s.actions.length !== b) applied.push(`drop_actions×${b - s.actions.length}`);
  }

  // 8. Collapse single-child Stack chains (reduces depth without losing content).
  for (let guard = 0; guard < LIMITS.maxNodes; guard++) {
    const parentOf = new Map<string, Json>();
    for (const n of s.nodes)
      for (const c of (n['children'] as string[] | undefined) ?? []) parentOf.set(c, n);
    const victim = s.nodes.find(
      (n) =>
        n['type'] === 'Stack' &&
        (n['children'] as string[] | undefined)?.length === 1 &&
        (parentOf.has(String(n['id'])) || n['id'] === s.root),
    );
    if (!victim) break;
    const only = String((victim['children'] as string[])[0]);
    const p = parentOf.get(String(victim['id']));
    if (victim['id'] === s.root) s.root = only;
    else if (p)
      p['children'] = (p['children'] as string[]).map((c) => (c === victim['id'] ? only : c));
    s.nodes = s.nodes.filter((n) => n !== victim);
    applied.push('collapse_single_child_stack');
  }

  // 9. Prune nodes no longer reachable from the root, and actions on pruned nodes.
  const reach = new Set<string>();
  const byId = new Map(s.nodes.map((n) => [String(n['id']), n]));
  const queue = [String(s.root)];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const n = byId.get(id);
    if (reach.has(id) || !n) continue;
    reach.add(id);
    queue.push(...((n['children'] as string[] | undefined) ?? []));
  }
  const b9 = s.nodes.length;
  s.nodes = s.nodes.filter((n) => reach.has(String(n['id'])));
  if (s.nodes.length !== b9) applied.push(`prune_orphans×${b9 - s.nodes.length}`);
  if (Array.isArray(s.actions))
    s.actions = s.actions.filter((a) => reach.has(String((a as Json)['componentId'])));

  const kept = primaryCount(registry, s.nodes);
  const dropRatio = originalPrimaries ? 1 - kept / originalPrimaries : kept ? 0 : 1;
  return { spec: s, applied, dropRatio };
}

/** Too much was lost, unless a small surface still has a primary block (drop-rule floor, SA-SHR-06). */
const tooMuchDropped = (dropRatio: number, before: number, after: number) =>
  after === 0 ||
  (dropRatio > REPAIR.maxDropRatio && !(before <= REPAIR.smallSurfacePrimaries && after >= 1));

export const FALLBACK_TEXT =
  "I couldn't build that view safely. Your previous view is unchanged — try rephrasing or pick a suggestion.";

export function fallbackSpec(surfaceId: string, revision: number): UISpec {
  return {
    schemaVersion: SCHEMA_VERSION,
    surfaceId,
    revision,
    intent: { label: 'fallback', confidence: 'low' },
    root: 'fallback_text',
    nodes: [
      { id: 'fallback_text', type: 'Text', props: { text: FALLBACK_TEXT, tone: 'unavailable' } },
    ],
    sources: [],
    actions: [],
  };
}

const safeSurfaceId = (raw: unknown, fallback: string) =>
  isObj(raw) &&
  typeof raw['surfaceId'] === 'string' &&
  /^[a-z][a-z0-9_-]{0,47}$/.test(raw['surfaceId'])
    ? raw['surfaceId']
    : fallback;

/** validate → bounded repair (≤ 2 passes) → fallback that keeps the previous surface. */
export function pipeline(
  registry: Registry,
  raw: unknown,
  previous: UISpec | null,
  opts: { surfaceId?: string; revision?: number } = {},
): PipelineResult {
  const fb = (issues: Issue[], repairs: string[], reason: string): PipelineResult => ({
    outcome: 'fallback',
    spec:
      previous ?? fallbackSpec(safeSurfaceId(raw, opts.surfaceId ?? 'surface'), opts.revision ?? 0),
    firstPassIssues: issues,
    repairs,
    reason,
    retainedPrevious: !!previous,
  });

  let input: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > LIMITS.maxBytes)
      return fb([{ code: 'too_large', path: '', msg: `${raw.length} bytes` }], [], 'too_large');
    try {
      input = JSON.parse(raw);
    } catch (e) {
      return fb(
        [{ code: 'json_parse', path: '', msg: String(e).slice(0, 80) }],
        [],
        'unparseable_json',
      );
    }
  }
  const first = validate(registry, input);
  if (first.ok)
    return {
      outcome: 'pass',
      spec: first.spec,
      firstPassIssues: [],
      repairs: [],
      retainedPrevious: false,
    };
  if (first.issues.some((i) => i.code === 'too_large')) return fb(first.issues, [], 'too_large');

  const before =
    isObj(input) && Array.isArray(input['nodes'])
      ? primaryCount(registry, input['nodes'].filter(isObj))
      : 0;
  let current: unknown = input;
  const repairs: string[] = [];
  for (let pass = 0; pass < REPAIR.maxPasses; pass++) {
    const r = repair(registry, current);
    repairs.push(...r.applied);
    current = r.spec;
    const after =
      isObj(current) && Array.isArray(current['nodes'])
        ? primaryCount(registry, current['nodes'].filter(isObj))
        : 0;
    const ratio = before ? 1 - after / before : 1;
    if (tooMuchDropped(ratio, before, after))
      return fb(first.issues, repairs, 'repair_would_drop_too_much');
    const v = validate(registry, current);
    if (v.ok)
      return {
        outcome: 'repair',
        spec: v.spec,
        firstPassIssues: first.issues,
        repairs,
        retainedPrevious: false,
      };
  }
  return fb(first.issues, repairs, 'repair_exhausted');
}
