// SIE-183 (F-06/PC-04): RelationList rows must equal the recorded relation they name (kind, tier, source).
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
type Props = { title: string; relations: Row[]; emptyText?: string };

const rec = (id: string) => {
  const r = FACTS.relations.find((x) => x.id === id);
  if (!r) throw new Error(`fixture relation ${id} missing`);
  return r;
};
const row = (id: string, over: Partial<Row> = {}): Row => {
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
const toolSources: SourceLookup = {
  get: (id) => {
    const s = FACTS.sources.some((x) => x.id === id) ? toSource(id) : undefined;
    return s && { trust: s.trust, availability: s.availability };
  },
};
const check = (relations: Row[], sources: SourceLookup = toolSources) =>
  RelationList.check?.({ title: 't', relations } as Props as never, sources) ?? [];

describe('RelationList recorded integrity (SIE-183)', () => {
  it('accepts recorded rows r1, r3 and r5 unchanged', () => {
    expect(check([row('r1'), row('r3'), row('r5')])).toEqual([]);
  });

  it('accepts a valid empty no-link list', () => {
    expect(check([])).toEqual([]);
  });

  it('rejects r5 (thematic) relabelled documented', () => {
    expect(check([row('r1'), row('r5', { kind: 'documented' })])).toEqual([
      expect.objectContaining({ code: 'relation_kind_mismatch', path: 'relations.1.kind' }),
    ]);
  });

  it('rejects r5 (REPORTED) relabelled VERIFIED', () => {
    expect(check([row('r5', { tier: 'VERIFIED' })])).toEqual([
      expect.objectContaining({ code: 'relation_tier_mismatch', path: 'relations.0.tier' }),
    ]);
  });

  it('rejects a mismatched genuine tool_fact source', () => {
    const other = FACTS.sources.find((s) => s.id !== rec('r1').sourceId);
    expect(other).toBeDefined();
    expect(check([row('r1', { sourceRef: other!.id })])).toEqual([
      expect.objectContaining({ code: 'relation_source_mismatch', path: 'relations.0.sourceRef' }),
    ]);
  });

  it('rejects an invented relation id citing the legitimate source', () => {
    expect(check([row('r1', { id: 'r99' })])).toEqual([
      expect.objectContaining({ code: 'relation_unknown_id', path: 'relations.0.id' }),
    ]);
  });

  it('still reports documented_without_tool_source for an untrusted source', () => {
    const untrusted: SourceLookup = {
      get: () => ({ trust: 'model_claim' as never, availability: 'available' }),
    };
    expect(check([row('r1')], untrusted)).toEqual([
      expect.objectContaining({ code: 'documented_without_tool_source', path: 'relations.0' }),
    ]);
  });
});
