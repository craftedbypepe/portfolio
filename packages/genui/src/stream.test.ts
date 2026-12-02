import { describe, expect, it } from 'vitest';
import {
  chunkStream,
  createRuntime,
  INTERRUPTED_MESSAGE,
  readNdjson,
  seededChunks,
  settleStream,
  toNdjson,
  type UISpec,
} from './index.js';
import { deepSpec, mutate, validSpec, wideSpec } from './test/fixtures.js';

const rt = createRuntime();

const run = async (text: string, opts: { seed?: number; cutAt?: number } = {}) => {
  const previews: UISpec[] = [];
  const asm = rt.assembler((p) => previews.push(p));
  const result = await readNdjson(chunkStream(seededChunks(text, opts.seed), opts), asm);
  return { ...result, previews };
};

describe('NDJSON stream', () => {
  it('round-trips a spec across arbitrary chunk boundaries with no invalid preview state', async () => {
    for (const seed of [1, 7, 42, 99, 1234]) {
      const { assembled, stats, previews } = await run(toNdjson(validSpec()), { seed });
      expect(stats.invalidStates).toBe(0);
      expect(stats.rejectedLines).toBe(0);
      expect(stats.ended).toBe(true);
      expect(previews.length).toBeGreaterThan(1);
      expect(rt.pipeline(assembled, null)).toMatchObject({ outcome: 'pass', spec: validSpec() });
    }
  });

  it('emits nodes parent-first, so every preview is a valid surface', async () => {
    const { previews } = await run(toNdjson(validSpec()));
    for (const p of previews) expect(rt.validate(p).ok).toBe(true);
    expect(previews.map((p) => p.nodes.length)).toEqual([1, 2, 3, 4, 5, 5]);
  });

  it('cumulative guard: oversize and deep streams never preview an invalid state (SA-SHR-04)', async () => {
    for (const spec of [wideSpec(70), deepSpec(9)]) {
      const { assembled, stats } = await run(toNdjson(spec));
      expect(stats.invalidStates).toBe(0);
      expect(stats.rejected.map((r) => r.reason)).toEqual(
        expect.arrayContaining([expect.stringMatching(/preview_cap_(nodes|depth)/)]),
      );
      expect(rt.validate(rt.pipeline(assembled, null).spec).ok).toBe(true);
    }
  });

  it('rejects a corrupted line and renders the rest', async () => {
    const lines = toNdjson(validSpec()).split('\n');
    lines.splice(4, 0, '{"n":{"id":"broken","ty#garbage');
    const { stats, previews } = await run(lines.join('\n'));
    expect(stats.rejected).toEqual([{ line: 5, reason: 'json_parse' }]);
    expect(previews.at(-1)?.nodes).toHaveLength(5);
  });

  it('never commits a node whose source has not arrived or has no value', async () => {
    const spec = mutate((s) => (s.sources[0].availability = 'gap'));
    const { stats, previews } = await run(toNdjson(spec as UISpec));
    expect(stats.invalidStates).toBe(0);
    expect(previews.at(-1)?.nodes.map((n) => n.id)).not.toContain('cmp');
  });

  it('rejects units before the header and unknown units', async () => {
    const [header, ...rest] = toNdjson(validSpec()).split('\n');
    const text = [
      `{"n":{"id":"x","type":"Text","props":{"text":"a","tone":"body"}}}`,
      header,
      '{"zzz":1}',
      ...rest,
    ].join('\n');
    const { stats } = await run(text);
    expect(stats.rejected.slice(0, 2).map((r) => r.reason)).toEqual([
      'header_required',
      'unknown_unit',
    ]);
  });

  it('interruption keeps the previous surface and says so (SA-SHR-08)', async () => {
    const previous = validSpec();
    const next = { ...validSpec(), revision: 2 };
    const result = await run(toNdjson(next), { cutAt: 0.6 });
    expect(result.stats.interrupted).toBe(true);
    const settled = settleStream(rt.registry, result, previous);
    expect(settled).toMatchObject({
      outcome: 'fallback',
      reason: 'interrupted',
      retainedPrevious: true,
    });
    expect(settled.spec).toBe(previous);
    expect(INTERRUPTED_MESSAGE).toMatch(/previous view is unchanged/);
  });

  it('a typed error unit ends the stream as a fallback with its code', async () => {
    const text = toNdjson(validSpec(), {
      error: { code: 'tool_timeout', message: 'Source took too long' },
    });
    const result = await run(text);
    expect(result.stats.error).toEqual({ code: 'tool_timeout', message: 'Source took too long' });
    expect(settleStream(rt.registry, result, null)).toMatchObject({
      outcome: 'fallback',
      reason: 'stream_error:tool_timeout',
    });
  });

  it('an aborted read stops cleanly', async () => {
    const ctrl = new AbortController();
    const asm = rt.assembler(() => ctrl.abort());
    const result = await readNdjson(
      chunkStream(seededChunks(toNdjson(validSpec())), { delayMs: 1 }),
      asm,
      ctrl.signal,
    );
    expect(result.stats.interrupted).toBe(true);
    expect(result.stats.ended).toBe(false);
  });
});
