// Recorded demo mode (SF-17, S6). A recorded answer is a versioned fixture holding the exact NDJSON units a
// composition produced, keyed by demoKey(model, promptVersion, payload, question). Playback streams those units
// through the same genui validator and renderer as live mode, so a demo exercises the real runtime with no keys
// and no cost. Fixtures are dated and expire, are labelled "Recorded demo" in the UI, and never claim to be live.
import { demoKey, type DemoKeyInput } from '@portfolio/ai-core';
import { toNdjson, type Registry, type UISpec, validate } from '@portfolio/genui';
import { z } from 'zod';

export const FIXTURE_FORMAT = 'p27-recorded/1';
export const EXPIRY_WARNING_DAYS = 30;

const DemoKeyInputSchema = z.strictObject({
  model: z.string().min(1).max(80),
  promptVersion: z.string().min(1).max(80),
  payload: z.unknown(),
  question: z.string().max(500).optional(),
});

export const RecordedFixtureSchema = z.strictObject({
  format: z.literal(FIXTURE_FORMAT),
  key: z.string().regex(/^[0-9a-f]{16}$/),
  request: DemoKeyInputSchema,
  mode: z.literal('recorded'),
  recordedAt: z.iso.date(),
  /** Fixtures expire: source data changes, and some licences limit caching (e.g. [removed museum], 4 weeks). */
  expiresAt: z.iso.date(),
  generator: z.strictObject({
    kind: z.enum(['hand-authored', 'scripted', 'model']),
    /** For kind "model": the model id that produced it. Hand-authored fixtures are never presented as model output. */
    model: z.string().max(80).optional(),
    note: z.string().max(300),
  }),
  /** Where the facts in this fixture come from, and under which terms. */
  provenance: z
    .array(
      z.strictObject({
        sourceId: z.string().max(60),
        provider: z.string().max(80),
        licence: z.string().max(80),
        retrievedAt: z.iso.date(),
      }),
    )
    .max(40),
  ndjson: z.string().min(1).max(64_000),
  /** Optional delay in ms before each line, for realistic playback. Must match the line count. */
  timingMs: z.array(z.number().int().min(0).max(10_000)).optional(),
});
export type RecordedFixture = z.infer<typeof RecordedFixtureSchema>;

export type FixtureStatus = 'valid' | 'expiring' | 'expired';

export class ExpiredFixtureError extends Error {
  constructor(
    readonly key: string,
    readonly expiresAt: string,
  ) {
    super(`Recorded fixture ${key} expired on ${expiresAt}`);
  }
}

const lines = (ndjson: string) => ndjson.split('\n').filter((l) => l.trim());
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

export function fixtureStatus(f: Pick<RecordedFixture, 'expiresAt'>, now: Date): FixtureStatus {
  const left = (day(f.expiresAt) - now.getTime()) / 86_400_000;
  return left <= 0 ? 'expired' : left <= EXPIRY_WARNING_DAYS ? 'expiring' : 'valid';
}

export interface FixtureCheck {
  ok: boolean;
  problems: string[];
}

/**
 * Schema, key integrity (the key must be the demoKey of the request), parseable units and, given the app's
 * registry, a valid final spec. Without a registry (repo-wide checks) the spec check is the app's job.
 */
export async function checkFixture(raw: unknown, registry: Registry | null): Promise<FixtureCheck> {
  const parsed = RecordedFixtureSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  const f = parsed.data;
  const problems: string[] = [];
  if ((await demoKey(f.request as DemoKeyInput)) !== f.key)
    problems.push('key does not match demoKey(request)');
  if (f.expiresAt <= f.recordedAt) problems.push('expiresAt must be after recordedAt');
  if (f.generator.kind === 'model' && !f.generator.model)
    problems.push('model-generated fixtures must name the model');
  const units = lines(f.ndjson);
  if (f.timingMs && f.timingMs.length !== units.length)
    problems.push('timingMs length must equal the number of lines');
  const doc: Record<string, unknown> & {
    nodes: unknown[];
    sources: unknown[];
    actions: unknown[];
  } = { nodes: [], sources: [], actions: [] };
  for (const [i, line] of units.entries()) {
    try {
      const u = JSON.parse(line) as Record<string, unknown>;
      if (u['h']) Object.assign(doc, u['h']);
      else if (u['src']) doc.sources.push(u['src']);
      else if (u['n']) doc.nodes.push(u['n']);
      else if (u['a']) doc.actions.push(u['a']);
    } catch {
      problems.push(`line ${i + 1} is not JSON`);
    }
  }
  if (!units.at(-1)?.includes('"end"')) problems.push('the stream must end with an end unit');
  if (registry) {
    const v = validate(registry, doc);
    if (!v.ok) problems.push(`final spec invalid: ${v.issues.map((i) => i.code).join(', ')}`);
  }
  return { ok: problems.length === 0, problems };
}

/** Builds a fixture from a spec. The key is computed, never typed by hand. */
export async function recordFixture(opts: {
  request: DemoKeyInput;
  spec: UISpec;
  recordedAt: string;
  expiresAt: string;
  generator: RecordedFixture['generator'];
  provenance: RecordedFixture['provenance'];
  timingMs?: number[];
}): Promise<RecordedFixture> {
  return {
    format: FIXTURE_FORMAT,
    key: await demoKey(opts.request),
    request: opts.request,
    mode: 'recorded',
    recordedAt: opts.recordedAt,
    expiresAt: opts.expiresAt,
    generator: opts.generator,
    provenance: opts.provenance,
    ndjson: toNdjson(opts.spec),
    ...(opts.timingMs ? { timingMs: opts.timingMs } : {}),
  };
}

/** Streams a fixture's units, line by line. Refuses an expired fixture. Same bytes on every run. */
export function playFixture(
  f: RecordedFixture,
  opts: { now: Date; speed?: number; signal?: AbortSignal },
): ReadableStream<Uint8Array> {
  if (fixtureStatus(f, opts.now) === 'expired') throw new ExpiredFixtureError(f.key, f.expiresAt);
  const units = lines(f.ndjson);
  const enc = new TextEncoder();
  const speed = opts.speed ?? 1;
  let i = 0;
  return new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      if (opts.signal?.aborted) return ctrl.error(new Error('aborted'));
      if (i >= units.length) return ctrl.close();
      const delay = f.timingMs?.[i] ?? 0;
      if (delay && speed > 0) await new Promise((r) => setTimeout(r, delay / speed));
      ctrl.enqueue(enc.encode(`${units[i++]}\n`));
    },
  });
}

/** Deterministic answer when no recorded fixture matches: honest, never a guess. */
export function noRecordingSpec(
  surfaceId: string,
  suggestions: { id: string; label: string }[],
): UISpec {
  return {
    schemaVersion: '1.0',
    surfaceId,
    revision: 0,
    intent: { label: 'recorded demo', confidence: 'high' },
    root: 'no_recording',
    nodes: [
      {
        id: 'no_recording',
        type: 'LimitationNotice',
        props: {
          text: 'The recorded demo does not include an answer to that request. Live answers are switched off, so pick one of the recorded steps instead.',
          ...(suggestions.length ? { alternatives: suggestions.slice(0, 5) } : {}),
        },
      },
    ],
    sources: [],
    actions: suggestions.length
      ? [
          {
            id: 'a_pick',
            kind: 'clarify_answer',
            componentId: 'no_recording',
            label: 'Pick a recorded step',
          },
        ]
      : [],
  };
}

export type Lookup =
  | { kind: 'recorded'; fixture: RecordedFixture; status: Exclude<FixtureStatus, 'expired'> }
  | { kind: 'expired'; key: string; expiresAt: string }
  | { kind: 'none'; key: string };

/** A set of fixtures looked up by the demoKey of a request. */
export class RecordedLibrary {
  private readonly byKey = new Map<string, RecordedFixture>();
  constructor(fixtures: readonly RecordedFixture[]) {
    for (const f of fixtures) {
      if (this.byKey.has(f.key)) throw new Error(`Duplicate recorded fixture key ${f.key}`);
      this.byKey.set(f.key, f);
    }
  }
  get size() {
    return this.byKey.size;
  }
  async lookup(request: DemoKeyInput, now: Date): Promise<Lookup> {
    const key = await demoKey(request);
    const f = this.byKey.get(key);
    if (!f) return { kind: 'none', key };
    const status = fixtureStatus(f, now);
    return status === 'expired'
      ? { kind: 'expired', key, expiresAt: f.expiresAt }
      : { kind: 'recorded', fixture: f, status };
  }
}
