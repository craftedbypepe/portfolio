// SIE-200 (F-06/PC-04): RelationList rows must display the recorded directional endpoints (exact entity ID or
// exact canonical name) and the exact recorded relation label. Offline, recorded fixtures only.
import type { SourceLookup } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, RelationList, toSource } from './domain.js';

type Row = {
  id: string;
  from: string;
  to: string;
  label: string;
  kind: 'documented' | 'thematic';
  tier: 'VERIFIED' | 'REPORTED';
  sourceRef: string;
};

const rec = (id: string) => {
  const r = FACTS.relations.find((x) => x.id === id);
  if (!r) throw new Error(`fixture relation ${id} missing`);
  return r;
};
const nameOf = (id: string) => {
  const e = FACTS.entities.find((x) => x.id === id);
  if (!e) throw new Error(`fixture entity ${id} missing`);
  return e.name;
};
const base = (id: string, over: Partial<Row> = {}): Row => {
  const r = rec(id);
  return {
    id: r.id,
    from: r.from,
    to: r.to,
    label: r.label,
    kind: r.kind,
    tier: r.tier,
    sourceRef: r.sourceId,
    ...over,
  };
};
const idRow = (id: string, over: Partial<Row> = {}) => base(id, over);
const nameRow = (id: string, over: Partial<Row> = {}) =>
  base(id, { from: nameOf(rec(id).from), to: nameOf(rec(id).to), ...over });

const toolSources: SourceLookup = {
  get: (id) => {
    const s = FACTS.sources.some((x) => x.id === id) ? toSource(id) : undefined;
    return s && { trust: s.trust, availability: s.availability };
  },
};
const check = (relations: Row[], sources: SourceLookup = toolSources) =>
  RelationList.check?.({ title: 't', relations } as never, sources) ?? [];

const ALL = ['r1', 'r2', 'r3', 'r4', 'r5'];

describe('RelationList endpoint and label provenance (SIE-200)', () => {
  it('covers exactly the five recorded relations', () => {
    expect(FACTS.relations.map((r) => r.id)).toEqual(ALL);
  });

  it.each(ALL)('accepts %s with canonical entity names (composer form)', (id) => {
    expect(check([nameRow(id)])).toEqual([]);
  });

  it.each(ALL)('accepts %s with recorded entity IDs', (id) => {
    expect(check([idRow(id)])).toEqual([]);
  });

  it('accepts one endpoint as a name and the other as an ID, preserving subset and order', () => {
    expect(check([nameRow('r5'), idRow('r2'), base('r1', { to: nameOf('bauhaus') })])).toEqual([]);
  });

  it('accepts a valid empty no-link list', () => {
    expect(check([])).toEqual([]);
  });

  it.each(ALL)('rejects %s with swapped endpoints (ids and names)', (id) => {
    const r = rec(id);
    for (const rows of [
      [idRow(id, { from: r.to, to: r.from })],
      [nameRow(id, { from: nameOf(r.to), to: nameOf(r.from) })],
    ]) {
      expect(check(rows)).toEqual([
        expect.objectContaining({ code: 'relation_from_mismatch', path: 'relations.0.from' }),
        expect.objectContaining({ code: 'relation_to_mismatch', path: 'relations.0.to' }),
      ]);
    }
  });

  it('rejects r1 claiming a different known entity as the "to" endpoint (name and ID)', () => {
    for (const to of [nameOf('gropius'), 'gropius']) {
      expect(check([base('r1', { to })])).toEqual([
        expect.objectContaining({ code: 'relation_to_mismatch', path: 'relations.0.to' }),
      ]);
    }
  });

  it('rejects r1 "worked with" a wrong known "from" while keeping id, source and label', () => {
    expect(check([base('r1', { from: nameOf('perriand') })])).toEqual([
      expect.objectContaining({ code: 'relation_from_mismatch', path: 'relations.0.from' }),
    ]);
  });

  it('does not infer identity: case, whitespace, alias and unknown strings are rejected', () => {
    const from = rec('r1').from;
    const name = nameOf(from);
    const alias = FACTS.entities.find((e) => e.id === from)!.ids[0]!;
    for (const bad of [name.toLowerCase(), ` ${name}`, `${name} `, alias, 'Nobody', '']) {
      expect(check([base('r1', { from: bad })])).toEqual([
        expect.objectContaining({ code: 'relation_from_mismatch', path: 'relations.0.from' }),
      ]);
    }
  });

  it.each(ALL)('rejects %s with an altered label', (id) => {
    const label = rec(id).label;
    for (const bad of [`${label}!`, label.toUpperCase(), ` ${label}`, 'worked for', '']) {
      expect(check([nameRow(id, { label: bad })])).toEqual([
        expect.objectContaining({ code: 'relation_label_mismatch', path: 'relations.0.label' }),
      ]);
    }
  });

  it('reports every failing field at the right row path', () => {
    const codes = check([nameRow('r1'), nameRow('r2', { label: 'x', to: 'Nobody' })]).map(
      (p) => `${p.code}@${p.path}`,
    );
    expect(codes).toEqual([
      'relation_to_mismatch@relations.1.to',
      'relation_label_mismatch@relations.1.label',
    ]);
  });

  it('still reports existing kind, tier, source and unknown-id diagnostics', () => {
    expect(check([nameRow('r5', { kind: 'documented' })])).toEqual([
      expect.objectContaining({ code: 'relation_kind_mismatch' }),
    ]);
    expect(check([nameRow('r5', { tier: 'VERIFIED' })])).toEqual([
      expect.objectContaining({ code: 'relation_tier_mismatch' }),
    ]);
    const other = FACTS.sources.find((s) => s.id !== rec('r1').sourceId)!;
    expect(check([nameRow('r1', { sourceRef: other.id })])).toEqual([
      expect.objectContaining({ code: 'relation_source_mismatch' }),
    ]);
    expect(check([nameRow('r1', { id: 'r99' })])).toEqual([
      expect.objectContaining({ code: 'relation_unknown_id' }),
    ]);
  });

  it('still reports documented_without_tool_source for an untrusted source', () => {
    const untrusted: SourceLookup = {
      get: () => ({ trust: 'model_claim' as never, availability: 'available' }),
    };
    expect(check([nameRow('r1')], untrusted)).toEqual([
      expect.objectContaining({ code: 'documented_without_tool_source', path: 'relations.0' }),
    ]);
  });
});
