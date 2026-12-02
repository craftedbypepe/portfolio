// Typed UI events and server-side surface authority (SF-04). The server keeps each rendered surface (owner
// session, current revision, declared actions) and accepts an event only if it targets that exact revision,
// names a declared action on the right component, carries a valid payload and has not been seen before.
// Persistence is pluggable: memory here, Upstash in @portfolio/server-core.
import { z } from 'zod';
import type { Registry } from './registry.js';
import type { UISpec } from './spec.js';

export const EventEnvelopeSchema = z.strictObject({
  v: z.literal(1),
  /** Idempotency key: an event is accepted at most once. */
  eventId: z.uuid(),
  sessionId: z.string().regex(/^ses_[A-Za-z0-9_-]{8,64}$/),
  surfaceId: z.string().max(48),
  /** Revision of the surface the user acted on. */
  revision: z.number().int().nonnegative(),
  componentId: z.string().max(48),
  actionId: z.string().max(48),
  payload: z.unknown(),
  ts: z.iso.datetime(),
});
export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;

export type RejectCode =
  | 'envelope_invalid'
  | 'duplicate_event'
  | 'unknown_surface'
  | 'unauthorized_session'
  | 'stale_revision'
  | 'future_revision'
  | 'undeclared_action'
  | 'action_component_mismatch'
  | 'payload_invalid'
  | 'unknown_item';

export type Verdict =
  | { accepted: true; kind: string; payload: unknown; event: EventEnvelope }
  | { accepted: false; code: RejectCode; detail?: string };

export interface SurfaceRecord {
  sessionId: string;
  spec: UISpec;
}

export interface SurfaceStateStore {
  /** Surfaces are scoped to a session: surface ids come from the model and repeat across visitors. */
  get(sessionId: string, surfaceId: string): Promise<SurfaceRecord | null>;
  /** Stores a new revision. Must reject (throw) a revision that is not strictly greater than the current one. */
  put(record: SurfaceRecord): Promise<void>;
  /** Atomically marks an event id as seen. Returns false if it was already seen. */
  claimEvent(eventId: string, ttlS: number): Promise<boolean>;
}

export class MemorySurfaceStateStore implements SurfaceStateStore {
  private readonly surfaces = new Map<string, SurfaceRecord>();
  private readonly events = new Map<string, number>();
  constructor(private readonly now: () => number = Date.now) {}

  async get(sessionId: string, surfaceId: string) {
    return this.surfaces.get(`${sessionId}:${surfaceId}`) ?? null;
  }
  async put(record: SurfaceRecord) {
    const key = `${record.sessionId}:${record.spec.surfaceId}`;
    const cur = this.surfaces.get(key);
    if (cur && record.spec.revision <= cur.spec.revision)
      throw new Error(`non-monotonic revision ${record.spec.revision} <= ${cur.spec.revision}`);
    this.surfaces.set(key, record);
  }
  async claimEvent(eventId: string, ttlS: number) {
    const exp = this.events.get(eventId);
    if (exp !== undefined && exp > this.now()) return false;
    this.events.set(eventId, this.now() + ttlS * 1000);
    return true;
  }
}

/** Item ids a component exposes to actions: every `id` inside its props' arrays (items, subjects, options…). */
export function itemIdsOf(props: unknown): Set<string> {
  const ids = new Set<string>();
  const walk = (v: unknown, inArray: boolean) => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, true));
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        if (inArray && k === 'id' && typeof x === 'string') ids.add(x);
        else walk(x, false);
      }
  };
  walk(props, false);
  return ids;
}

export const EVENT_TTL_S = 24 * 3_600;

export class SurfaceStore {
  constructor(
    private readonly registry: Registry,
    private readonly store: SurfaceStateStore = new MemorySurfaceStateStore(),
  ) {}

  put(sessionId: string, spec: UISpec) {
    return this.store.put({ sessionId, spec });
  }

  async current(sessionId: string, surfaceId: string) {
    return (await this.store.get(sessionId, surfaceId))?.spec;
  }

  async handle(raw: unknown): Promise<Verdict> {
    const p = EventEnvelopeSchema.safeParse(raw);
    if (!p.success)
      return {
        accepted: false,
        code: 'envelope_invalid',
        detail: p.error.issues.map((i) => `${i.path.join('.')}:${i.code}`).join(','),
      };
    const e = p.data;
    const rec = await this.store.get(e.sessionId, e.surfaceId);
    if (!rec) return { accepted: false, code: 'unknown_surface' };
    if (rec.sessionId !== e.sessionId) return { accepted: false, code: 'unauthorized_session' };
    if (e.revision < rec.spec.revision)
      return {
        accepted: false,
        code: 'stale_revision',
        detail: `${e.revision} < ${rec.spec.revision}`,
      };
    if (e.revision > rec.spec.revision) return { accepted: false, code: 'future_revision' };
    const action = rec.spec.actions.find((a) => a.id === e.actionId);
    if (!action) return { accepted: false, code: 'undeclared_action' };
    if (action.componentId !== e.componentId)
      return { accepted: false, code: 'action_component_mismatch' };
    const schema = this.registry.actions[action.kind];
    const pay = schema?.safeParse(e.payload);
    if (!pay?.success) return { accepted: false, code: 'payload_invalid' };
    // Item-level authorisation: a referenced item must exist in the rendered component.
    const data = pay.data as { itemId?: string; optionId?: string };
    const itemId = data.itemId ?? data.optionId;
    if (itemId !== undefined) {
      const node = rec.spec.nodes.find((n) => n.id === e.componentId);
      const ids = itemIdsOf(node?.props);
      // A single-entity component (e.g. Card) may only reference itself.
      if (!ids.has(itemId) && !(ids.size === 0 && itemId === e.componentId))
        return { accepted: false, code: 'unknown_item' };
    }
    // Claim last, so a rejected event never burns its id, and concurrent duplicates race on one atomic claim.
    if (!(await this.store.claimEvent(e.eventId, EVENT_TTL_S)))
      return { accepted: false, code: 'duplicate_event' };
    return { accepted: true, kind: action.kind, payload: pay.data, event: e };
  }
}
