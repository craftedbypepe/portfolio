// SIE-196 (F-03/F-09): EntityProfile identity and source must equal the recorded entity it names.
import type { SourceLookup, UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { EntityProfile, FACTS, toSource } from './domain.js';
import { INITIAL_STATE, compose, route } from './journey.js';

type Props = {
  entityId: string;
  name: string;
  kind: string;
  dates: string;
  summary: string;
  sourceRef: string;
};

const rec = (id: string) => {
  const e = FACTS.entities.find((x) => x.id === id);
  if (!e) throw new Error(`fixture entity ${id} missing`);
  return e;
};
const props = (id: string, over: Partial<Props> = {}): Props => {
  const e = rec(id);
  return {
    entityId: e.id,
    name: e.name,
    kind: e.kind,
    dates: e.dates,
    summary: e.summary,
    sourceRef: e.sourceId,
    ...over,
  };
};
const toolSources: SourceLookup = {
  get: (id) => {
    const s = FACTS.sources.some((x) => x.id === id) ? toSource(id) : undefined;
    return s && { trust: s.trust, availability: s.availability };
  },
};
const check = (p: Props, sources: SourceLookup = toolSources) =>
  EntityProfile.check?.(p as never, sources) ?? [];

const other = (id: string) => {
  const e = FACTS.entities.find((x) => x.id !== id && x.name !== rec(id).name);
  if (!e) throw new Error('need a second fixture entity');
  return e;
};

describe('EntityProfile recorded identity and provenance (SIE-196)', () => {
  it('accepts the composer-built profile for a recorded entity', () => {
    const spec = compose(route('Show me Bauhaus', INITIAL_STATE), INITIAL_STATE) as UISpec;
    const node = spec.nodes.find((n) => n.type === 'EntityProfile');
    expect(node).toBeDefined();
    expect(check(node!.props as Props)).toEqual([]);
  });

  it('accepts every recorded entity copied verbatim', () => {
    for (const e of FACTS.entities) expect(check(props(e.id))).toEqual([]);
  });

  it('keeps the summary free-form', () => {
    const id = FACTS.entities[0]!.id;
    expect(check(props(id, { summary: 'A differently worded grounded summary.' }))).toEqual([]);
  });

  it('rejects an unknown, case-changed or trimmed-alias entity id', () => {
    const e = FACTS.entities[0]!;
    for (const entityId of ['invented-entity', e.id.toUpperCase() + 'x', ` ${e.id} `]) {
      expect(check(props(e.id, { entityId }))).toEqual([
        expect.objectContaining({ code: 'entity_unknown_id', path: 'entityId' }),
      ]);
    }
  });

  it('rejects a swapped name', () => {
    const id = FACTS.entities[0]!.id;
    expect(check(props(id, { name: other(id).name }))).toEqual([
      expect.objectContaining({ code: 'entity_name_mismatch', path: 'name' }),
    ]);
  });

  it('rejects a swapped kind', () => {
    const e = FACTS.entities[0]!;
    const kind = e.kind === 'person' ? 'movement' : 'person';
    expect(check(props(e.id, { kind }))).toEqual([
      expect.objectContaining({ code: 'entity_kind_mismatch', path: 'kind' }),
    ]);
  });

  it('rejects swapped dates', () => {
    const e = FACTS.entities[0]!;
    const dates = FACTS.entities.find((x) => x.dates !== e.dates)!.dates;
    expect(check(props(e.id, { dates }))).toEqual([
      expect.objectContaining({ code: 'entity_dates_mismatch', path: 'dates' }),
    ]);
  });

  it('rejects a swapped (but real) source', () => {
    const e = FACTS.entities[0]!;
    const sourceRef = FACTS.sources.find((s) => s.id !== e.sourceId)!.id;
    expect(check(props(e.id, { sourceRef }))).toEqual([
      expect.objectContaining({ code: 'entity_source_mismatch', path: 'sourceRef' }),
    ]);
  });

  it('rejects a recorded source that is not tool_fact trust', () => {
    const e = FACTS.entities[0]!;
    const weak: SourceLookup = {
      get: (id) =>
        ({
          trust: id === e.sourceId ? 'model_claim' : 'tool_fact',
          availability: 'available',
        }) as never,
    };
    expect(check(props(e.id), weak)).toEqual([
      expect.objectContaining({ code: 'entity_without_tool_source', path: 'sourceRef' }),
    ]);
  });

  it('reports all mismatches together for a wholesale swap', () => {
    const a = FACTS.entities[0]!;
    const b = FACTS.entities.find(
      (x) =>
        x.name !== a.name && x.kind !== a.kind && x.dates !== a.dates && x.sourceId !== a.sourceId,
    );
    if (!b) return;
    const codes = check(
      props(a.id, { name: b.name, kind: b.kind, dates: b.dates, sourceRef: b.sourceId }),
    ).map((p) => p.code);
    expect(codes).toEqual([
      'entity_name_mismatch',
      'entity_kind_mismatch',
      'entity_dates_mismatch',
      'entity_source_mismatch',
    ]);
  });
});
