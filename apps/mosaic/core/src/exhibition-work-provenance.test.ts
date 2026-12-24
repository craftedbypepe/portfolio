// SIE-198 (F-07/PC-05): ExhibitionBoard exhibits must resolve to a recorded work and match its identity and source.
import type { SourceLookup } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { ExhibitionBoard, FACTS, toSource } from './domain.js';
import {
  INITIAL_STATE,
  SIGNATURE_JOURNEY,
  compose,
  nextState,
  route,
  type MosaicState,
} from './journey.js';

type Exhibit = {
  id: string;
  title: string;
  maker: string;
  year: number;
  rationale: string;
  claimKind: 'documented' | 'thematic' | 'interpretation';
  sourceRef: string;
};

const rec = (id: string) => {
  const w = FACTS.works.find((x) => x.id === id);
  if (!w) throw new Error(`fixture work ${id} missing`);
  return w;
};
const ex = (id: string, over: Partial<Exhibit> = {}): Exhibit => {
  const w = rec(id);
  return {
    id,
    title: w.title,
    maker: w.maker,
    year: w.year,
    rationale: 'r',
    claimKind: 'documented',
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
const check = (exhibits: Exhibit[], sources: SourceLookup = toolSources) =>
  ExhibitionBoard.check?.({ theme: 't', exhibits } as never, sources) ?? [];
const codes = (exhibits: Exhibit[], sources?: SourceLookup) =>
  check(exhibits, sources).map((p) => p.code);

describe('ExhibitionBoard recorded work provenance (SIE-198)', () => {
  it('accepts every composer-built exhibition, including contemporary thematic works', () => {
    let state: MosaicState = INITIAL_STATE;
    const boards: Exhibit[][] = [];
    for (const q of SIGNATURE_JOURNEY) {
      const r = route(q, state);
      const spec = compose(r, state);
      state = nextState(state, r, spec);
      const b = spec?.nodes.find((n) => n.type === 'ExhibitionBoard');
      if (b) boards.push((b.props as { exhibits: Exhibit[] }).exhibits);
    }
    expect(boards.length).toBeGreaterThan(0);
    for (const b of boards) expect(check(b)).toEqual([]);
    expect(boards.flat().some((e) => e.id === 'sk4' && e.claimKind === 'thematic')).toBe(true);
  });

  it('accepts a valid subset in any order with all claim kinds preserved', () => {
    expect(
      check([
        ex('sk4', { claimKind: 'thematic' }),
        ex('wassily', { claimKind: 'interpretation' }),
        ex('butterfly'),
      ]),
    ).toEqual([]);
  });

  it('rejects an unknown work id', () => {
    expect(codes([ex('wassily'), ex('wassily', { id: 'invented' })])).toEqual([
      'exhibit_unknown_work',
    ]);
  });

  it('rejects a repeated exhibit id', () => {
    expect(check([ex('wassily'), ex('cesca'), ex('wassily')])).toEqual([
      expect.objectContaining({ code: 'exhibit_duplicate_id', path: 'exhibits.2.id' }),
    ]);
  });

  it('rejects swapped title, maker and year', () => {
    expect(codes([ex('wassily', { title: rec('cesca').title })])).toEqual([
      'exhibit_title_mismatch',
    ]);
    expect(codes([ex('wassily', { maker: rec('sk4').maker })])).toEqual(['exhibit_maker_mismatch']);
    expect(codes([ex('wassily', { year: rec('wassily').year + 1 })])).toEqual([
      'exhibit_year_mismatch',
    ]);
  });

  it('rejects a substituted source, even when it is another recorded tool_fact source', () => {
    const other = FACTS.sources.find((s) => s.id !== rec('wassily').sourceId);
    expect(other).toBeDefined();
    expect(check([ex('wassily', { sourceRef: other!.id })])).toEqual([
      expect.objectContaining({ code: 'exhibit_source_mismatch', path: 'exhibits.0.sourceRef' }),
    ]);
  });

  it('rejects an available resolved source that is not tool_fact', () => {
    const weak: SourceLookup = {
      get: (id) =>
        ({
          trust: id === rec('wassily').sourceId ? 'model_inference' : 'tool_fact',
          availability: 'available',
        }) as never,
    };
    expect(check([ex('wassily')], weak)).toEqual([
      expect.objectContaining({ code: 'exhibit_without_tool_source' }),
    ]);
  });

  it('leaves unresolved or unavailable sources to the generic provenance gate', () => {
    const gap: SourceLookup = { get: () => ({ trust: 'tool_fact', availability: 'gap' }) };
    expect(check([ex('wassily')], gap)).toEqual([]);
    expect(check([ex('wassily')], { get: () => undefined })).toEqual([]);
  });
});
