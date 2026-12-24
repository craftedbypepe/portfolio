// SIE-188 (F-03/PC-01): WorkGallery rows must equal the recorded work they name (tier, rights label, source).
import type { SourceLookup, UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, WorkGallery, toSource } from './domain.js';
import { INITIAL_STATE, applyLocal, compose, route } from './journey.js';

type Row = {
  id: string;
  title: string;
  maker: string;
  year: number;
  material: string;
  tier: number;
  rightsLabel: string;
  sourceRef: string;
};

const rec = (id: string) => {
  const w = FACTS.works.find((x) => x.id === id);
  if (!w) throw new Error(`fixture work ${id} missing`);
  return w;
};
const row = (id: string, over: Partial<Row> = {}): Row => {
  const w = rec(id);
  return {
    id: w.id,
    title: w.title,
    maker: w.maker,
    year: w.year,
    material: w.material,
    tier: w.tier,
    rightsLabel: w.rightsLabel,
    sourceRef: w.sourceId,
    ...over,
  };
};
const toolSources: SourceLookup = {
  get: (id) => {
    const s = FACTS.sources.some((x) => x.id === id) ? toSource(id) : undefined;
    return s && { trust: s.trust, availability: s.availability };
  },
};
const check = (works: Row[], sources: SourceLookup = toolSources) =>
  WorkGallery.check?.({ title: 't', works } as never, sources) ?? [];

describe('WorkGallery recorded rights integrity (SIE-188)', () => {
  it('accepts the composer-built gallery for the recorded Bauhaus set', () => {
    const spec = compose(route('Show me Bauhaus', INITIAL_STATE), INITIAL_STATE) as UISpec;
    const gallery = spec.nodes.find((n) => n.type === 'WorkGallery');
    expect(gallery).toBeDefined();
    expect(check((gallery!.props as { works: Row[] }).works)).toEqual([]);
  });

  it('accepts a valid copied recorded row', () => {
    expect(check([row('wassily'), row('butterfly')])).toEqual([]);
  });

  it('rejects an unknown work id', () => {
    expect(check([row('wassily', { id: 'invented-work' })])).toEqual([
      expect.objectContaining({ code: 'work_unknown_id', path: 'works.0.id' }),
    ]);
  });

  it('rejects a tier-2 work relabelled tier 1, and the with-images filter is not the gate', () => {
    expect(rec('wassily').tier).toBe(2);
    expect(check([row('wassily', { tier: 1 })])).toEqual([
      expect.objectContaining({ code: 'work_tier_mismatch', path: 'works.0.tier' }),
    ]);
  });

  it('rejects other tier mismatches', () => {
    expect(check([row('wassily', { tier: 4 })])).toEqual([
      expect.objectContaining({ code: 'work_tier_mismatch' }),
    ]);
    expect(check([row('wassily', { tier: 3 })])).toEqual([
      expect.objectContaining({ code: 'work_tier_mismatch' }),
    ]);
  });

  it('rejects an altered rights label', () => {
    expect(check([row('wassily', { rightsLabel: 'Open licence image' })])).toEqual([
      expect.objectContaining({
        code: 'work_rights_label_mismatch',
        path: 'works.0.rightsLabel',
      }),
    ]);
  });

  it('rejects a swapped genuine tool_fact source', () => {
    const other = FACTS.sources.find((s) => s.id !== rec('wassily').sourceId);
    expect(other).toBeDefined();
    expect(check([row('wassily', { sourceRef: other!.id })])).toEqual([
      expect.objectContaining({ code: 'work_source_mismatch', path: 'works.0.sourceRef' }),
    ]);
  });

  it('rejects an untrusted source for an otherwise matching row', () => {
    const untrusted: SourceLookup = {
      get: () => ({ trust: 'model_claim' as never, availability: 'available' }),
    };
    expect(check([row('wassily')], untrusted)).toEqual([
      expect.objectContaining({ code: 'work_without_tool_source', path: 'works.0.sourceRef' }),
    ]);
  });

  it('keeps the legitimate with-images filter returning the empty-state Text', () => {
    const spec = compose(route('Show me Bauhaus', INITIAL_STATE), INITIAL_STATE) as UISpec;
    const filtered = applyLocal(spec, 'with-images');
    expect(filtered.nodes.some((n) => n.type === 'WorkGallery')).toBe(false);
    expect(filtered.nodes.find((n) => n.type === 'Text')?.props['text']).toBe(
      'No works with reusable images in this set yet.',
    );
  });
});
