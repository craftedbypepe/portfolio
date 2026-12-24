// SIE-203 (F-03/F-09): WorkGallery rows must equal the recorded title, maker, year and material of the work they name.
import type { SourceLookup, UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, WorkGallery, toSource } from './domain.js';
import { INITIAL_STATE, compose, route } from './journey.js';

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
const sources: SourceLookup = {
  get: (id) => {
    const s = FACTS.sources.some((x) => x.id === id) ? toSource(id) : undefined;
    return s && { trust: s.trust, availability: s.availability };
  },
};
const check = (works: Row[]) => WorkGallery.check?.({ title: 't', works } as never, sources) ?? [];

describe('WorkGallery recorded identity integrity (SIE-203)', () => {
  it('has the seven recorded works and accepts every valid row', () => {
    expect(FACTS.works).toHaveLength(7);
    for (const w of FACTS.works) expect(check([row(w.id)])).toEqual([]);
    expect(check(FACTS.works.map((w) => row(w.id)))).toEqual([]);
  });

  it.each([
    ['title', 'work_title_mismatch', { title: 'Invented title' }],
    ['maker', 'work_maker_mismatch', { maker: 'Invented maker' }],
    ['year', 'work_year_mismatch', { year: 1 }],
    ['material', 'work_material_mismatch', { material: 'Invented material' }],
  ] as const)('rejects a changed %s for every recorded work', (field, code, over) => {
    for (const w of FACTS.works) {
      expect(check([row(w.id, over as Partial<Row>)])).toEqual([
        expect.objectContaining({ code, path: `works.0.${field}` }),
      ]);
    }
  });

  it('rejects a maker that drops the attribution qualifier', () => {
    const cesca = rec('cesca');
    expect(cesca.maker).toContain('(attribution under review)');
    expect(check([row('cesca', { maker: 'Marcel Breuer' })])).toEqual([
      expect.objectContaining({ code: 'work_maker_mismatch', path: 'works.0.maker' }),
    ]);
  });

  it('rejects swapped same-source Wassily/Cesca metadata', () => {
    const wassily = rec('wassily');
    const cesca = rec('cesca');
    expect(wassily.sourceId).toBe(cesca.sourceId);
    expect(check([row('wassily', { maker: cesca.maker })])).toEqual([
      expect.objectContaining({ code: 'work_maker_mismatch', path: 'works.0.maker' }),
    ]);
    expect(check([row('cesca', { maker: wassily.maker })])).toEqual([
      expect.objectContaining({ code: 'work_maker_mismatch', path: 'works.0.maker' }),
    ]);
    expect(check([row('wassily', { title: cesca.title })])).toEqual([
      expect.objectContaining({ code: 'work_title_mismatch', path: 'works.0.title' }),
    ]);
    expect(check([row('cesca', { title: wassily.title })])).toEqual([
      expect.objectContaining({ code: 'work_title_mismatch', path: 'works.0.title' }),
    ]);
  });

  it('keeps the unknown-id early return and rights/source checks', () => {
    expect(check([row('wassily', { id: 'invented-work', title: 'x' })])).toEqual([
      expect.objectContaining({ code: 'work_unknown_id', path: 'works.0.id' }),
    ]);
    expect(check([row('wassily', { tier: rec('wassily').tier + 1 })])).toEqual([
      expect.objectContaining({ code: 'work_tier_mismatch' }),
    ]);
    expect(check([row('wassily', { sourceRef: 'src_other' })])).toEqual([
      expect.objectContaining({ code: 'work_source_mismatch' }),
    ]);
  });

  it('accepts the composer-built gallery', () => {
    const spec = compose(route('Show me Bauhaus', INITIAL_STATE), INITIAL_STATE) as UISpec;
    const gallery = spec.nodes.find((n) => n.type === 'WorkGallery');
    expect(gallery).toBeDefined();
    expect(check((gallery!.props as { works: Row[] }).works)).toEqual([]);
  });
});
