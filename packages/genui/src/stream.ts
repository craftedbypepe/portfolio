// NDJSON UISpec streaming (SF-03). One JSON unit per line, parent-first:
//   {"h":{schemaVersion,surfaceId,revision,intent,root}} · {"src":Source} · {"n":Node} · {"a":Action}
//   · {"err":{code,message}} · {"end":true}
// Each unit is validated before it is committed to the preview, so partial JSON is never rendered. The cumulative
// guard (Stage A fix SA-SHR-04) caps the WHOLE preview — node count, depth, duplicate ids and bytes — because
// per-unit checks alone let oversize or deep streams render invalid intermediate states.
import { z } from 'zod';
import { LIMITS } from './limits.js';
import { allowsChild, type Registry } from './registry.js';
import {
  collectSourceRefs,
  schemasFor,
  sourceLookup,
  validate,
  validateNode,
  type Source,
  type UIAction,
  type UINode,
  type UISpec,
} from './spec.js';

export interface StreamError {
  code: string;
  message: string;
}

/** Encodes a spec as NDJSON units: header, sources, nodes breadth-first from the root, actions, end. */
export function toNdjson(spec: UISpec, opts: { error?: StreamError; end?: boolean } = {}): string {
  const { nodes, sources, actions, ...header } = spec;
  const lines = [JSON.stringify({ h: header })];
  for (const s of sources) lines.push(JSON.stringify({ src: s }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const order: UINode[] = [];
  const seen = new Set<string>();
  const queue = [spec.root];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const n = byId.get(id);
    if (seen.has(id) || !n) continue;
    seen.add(id);
    order.push(n);
    queue.push(...(n.children ?? []));
  }
  for (const n of nodes) if (!seen.has(n.id)) order.push(n);
  for (const n of order) lines.push(JSON.stringify({ n }));
  for (const a of actions) lines.push(JSON.stringify({ a }));
  if (opts.error) lines.push(JSON.stringify({ err: opts.error }));
  if (opts.end ?? !opts.error) lines.push(JSON.stringify({ end: true }));
  return lines.join('\n') + '\n';
}

export interface StreamStats {
  lines: number;
  rejectedLines: number;
  /** First 20 rejections, for diagnostics. */
  rejected: { line: number; reason: string }[];
  /** Preview states emitted, and how many of them failed full validation (must stay 0). */
  states: number;
  invalidStates: number;
  ended: boolean;
  interrupted: boolean;
  error?: StreamError;
}

const StreamErrorSchema = z.strictObject({
  code: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  message: z.string().max(300),
});

/**
 * Incremental consumer. `push` one line at a time; read `preview()` for the committed, always-valid surface,
 * and `finish()` for the raw assembled document that goes through the authoritative pipeline.
 */
export class StreamAssembler {
  private header: Omit<UISpec, 'nodes' | 'sources' | 'actions'> | null = null;
  private readonly sources: Source[] = [];
  private readonly committed = new Map<string, UINode>();
  private readonly depthOf = new Map<string, number>();
  private readonly actions: UIAction[] = [];
  private readonly raw = {
    nodes: [] as unknown[],
    sources: [] as unknown[],
    actions: [] as unknown[],
  };
  private bytes = 0;
  readonly stats: StreamStats = {
    lines: 0,
    rejectedLines: 0,
    rejected: [],
    states: 0,
    invalidStates: 0,
    ended: false,
    interrupted: false,
  };

  constructor(
    private readonly registry: Registry,
    private readonly onPreview?: (spec: UISpec) => void,
  ) {}

  private reject(reason: string) {
    this.stats.rejectedLines++;
    if (this.stats.rejected.length < 20)
      this.stats.rejected.push({ line: this.stats.lines, reason });
  }

  push(line: string): void {
    if (!line.trim() || this.stats.ended) return;
    this.stats.lines++;
    this.bytes += line.length;
    if (this.bytes > LIMITS.maxBytes) return this.reject('preview_cap_bytes');
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return this.reject('json_parse');
    }
    if (!msg || typeof msg !== 'object') return this.reject('unknown_unit');
    const schemas = schemasFor(this.registry);

    if ('h' in msg) {
      if (this.header) return this.reject('duplicate_header');
      const h = schemas.header.safeParse(msg['h']);
      if (!h.success) return this.reject('header_invalid');
      this.header = h.data;
      return;
    }
    if ('end' in msg) {
      this.stats.ended = true;
      return this.emit();
    }
    if ('err' in msg) {
      const e = StreamErrorSchema.safeParse(msg['err']);
      this.stats.error = e.success
        ? e.data
        : { code: 'stream_error', message: 'Malformed error unit' };
      return;
    }
    if (!this.header) return this.reject('header_required');

    if ('src' in msg) {
      this.raw.sources.push(msg['src']);
      const s = schemas.source.safeParse(msg['src']);
      if (!s.success) return this.reject('source_invalid');
      if (this.sources.some((x) => x.id === s.data.id)) return this.reject('duplicate_source');
      this.sources.push(s.data as Source);
      return;
    }
    if ('n' in msg) {
      this.raw.nodes.push(msg['n']);
      return this.commitNode(msg['n']);
    }
    if ('a' in msg) {
      this.raw.actions.push(msg['a']);
      const a = schemas.action.safeParse(msg['a']);
      if (!a.success) return this.reject('action_invalid');
      const target = this.committed.get(a.data.componentId);
      const def = target && this.registry.components.get(target.type)?.def;
      if (!def?.actions.includes(a.data.kind)) return this.reject('action_target_or_kind');
      if ((a.data.kind === 'navigate_internal') !== (typeof a.data.route === 'string'))
        return this.reject('action_route');
      if (this.actions.some((x) => x.id === a.data.id)) return this.reject('duplicate_action_id');
      this.actions.push(a.data as UIAction);
      return;
    }
    this.reject('unknown_unit');
  }

  private commitNode(rawNode: unknown) {
    const env = schemasFor(this.registry).node.safeParse(rawNode);
    if (!env.success) return this.reject('node_invalid');
    const v = validateNode(this.registry, env.data);
    if (!v.ok) return this.reject(`node_invalid:${env.data.type}`);
    const node: UINode = { ...env.data, props: v.props };
    const sources = sourceLookup(this.sources);
    const refsOk = collectSourceRefs(node.props).every(
      (r) => sources.get(r.ref)?.availability === 'available',
    );
    if (!refsOk) return this.reject('unresolved_source');
    const def = this.registry.components.get(node.type)?.def;
    if (!def || def.check?.(node.props, sources).length) return this.reject('component_rule');
    const parent = [...this.committed.values()].find((n) => n.children?.includes(node.id));
    const isRoot = node.id === this.header?.root;
    if (!isRoot && !parent) return this.reject(`unknown_parent:${node.id}`);
    const parentDef = parent && this.registry.components.get(parent.type)?.def;
    if (parent && (!parentDef || !allowsChild(parentDef, node.type)))
      return this.reject('child_not_allowed');
    // Cumulative guard: the preview as a whole must stay within the limits.
    const depth = parent ? (this.depthOf.get(parent.id) ?? 1) + 1 : 1;
    if (this.committed.has(node.id)) return this.reject('duplicate_id');
    if (this.committed.size >= LIMITS.maxNodes) return this.reject('preview_cap_nodes');
    if (depth > LIMITS.maxDepth) return this.reject('preview_cap_depth');
    this.committed.set(node.id, node);
    this.depthOf.set(node.id, depth);
    this.emit();
  }

  /** The committed surface: only validated units, children limited to committed nodes. */
  preview(): UISpec | null {
    if (!this.header || !this.committed.has(this.header.root)) return null;
    const nodes = [...this.committed.values()].map((n) =>
      n.children ? { ...n, children: n.children.filter((c) => this.committed.has(c)) } : n,
    );
    return {
      ...this.header,
      nodes,
      sources: [...this.sources],
      actions: [...this.actions],
    } as UISpec;
  }

  private emit() {
    const spec = this.preview();
    if (!spec) return;
    this.stats.states++;
    if (!validate(this.registry, spec).ok) this.stats.invalidStates++;
    this.onPreview?.(spec);
  }

  /** The raw document as streamed, for the authoritative validate → repair → fallback pipeline. */
  finish(): { assembled: unknown; stats: StreamStats } {
    if (!this.stats.ended) this.stats.interrupted = true;
    const assembled = this.header
      ? {
          ...this.header,
          nodes: this.raw.nodes,
          sources: this.raw.sources,
          actions: this.raw.actions,
        }
      : null;
    return { assembled, stats: this.stats };
  }
}

/** Reads an NDJSON byte stream into an assembler. A broken or aborted stream is recorded, never thrown. */
export async function readNdjson(
  stream: ReadableStream<Uint8Array>,
  assembler: StreamAssembler,
  signal?: AbortSignal,
): Promise<ReturnType<StreamAssembler['finish']>> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const onAbort = () => void reader.cancel().catch(() => {});
  signal?.addEventListener('abort', onAbort, { once: true });
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        assembler.push(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    }
    if (buffer.trim()) assembler.push(buffer);
  } catch {
    assembler.stats.interrupted = true;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
  return assembler.finish();
}

/** Splits text into deterministic pseudo-random chunks (seeded LCG), to test arbitrary network boundaries. */
export function seededChunks(text: string, seed = 42): string[] {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const chunks: string[] = [];
  for (let i = 0; i < text.length;) {
    const n = 3 + Math.floor(rnd() * 40);
    chunks.push(text.slice(i, i + n));
    i += n;
  }
  return chunks;
}

/** A byte stream over chunks; `cutAt` (0–1) errors the stream part-way to simulate an interruption. */
export function chunkStream(
  chunks: string[],
  opts: { cutAt?: number; delayMs?: number } = {},
): ReadableStream<Uint8Array> {
  const limit = opts.cutAt === undefined ? chunks.length : Math.floor(chunks.length * opts.cutAt);
  const enc = new TextEncoder();
  let i = 0;
  return new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      if (i >= limit) {
        if (limit < chunks.length) ctrl.error(new Error('stream interrupted'));
        else ctrl.close();
        return;
      }
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      ctrl.enqueue(enc.encode(chunks[i++]));
    },
  });
}
