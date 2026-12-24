// SIE-177 / F06: a PlaceComparison row must hold exactly one value per selected place and nothing else. Valid specs
// are built from comparePlaces over the recorded fixture, then each case mutates one thing. Offline, $0.
import { describe, expect, it } from 'vitest';
import { comparePlaces, FACTS, habitatRuntime } from './domain.js';

const rt = habitatRuntime();

type Props = {
  places: { id: string; name: string }[];
  rows: { key: string; values: { placeId: string; value: number; sourceRef: string }[] }[];
  claims?: unknown[];
};

const build = (ids: string[]) => {
  const c = comparePlaces(ids);
  if ('error' in c) throw new Error('fixture comparison failed');
  const sourceIds = [...new Set(c.rows.flatMap((r) => r.values.map((v) => v.sourceId)))];
  const props = {
    title: 'Comparison',
    places: c.places,
    rows: c.rows.map((r) => ({
      ...r,
      values: r.values.map(({ sourceId, ...v }) => ({ ...v, sourceRef: sourceId })),
    })),
  } as Props;
  return { props, sourceIds };
};

const codes = (ids: string[], mutate?: (p: Props) => void) => {
  const { props, sourceIds } = build(ids);
  mutate?.(props);
  const spec = {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'compare', confidence: 'high' },
    root: 'cmp',
    nodes: [{ id: 'cmp', type: 'PlaceComparison', props }],
    actions: [],
    sources: sourceIds.map((id) => {
      const s = FACTS.sources.find((x) => x.id === id)!;
      return {
        id,
        tool: 'habitat_facts',
        title: s.title,
        retrievedAt: `${s.retrievedAt}T00:00:00Z`,
        trust: 'tool_fact',
        availability: 'available',
        ...(s.scope ? { scope: s.scope } : {}),
        ...(s.period ? { period: s.period } : {}),
      };
    }),
  };
  const r = rt.validate(spec);
  return r.ok ? [] : r.issues.map((i) => i.code);
};

const TWO = ['porto', 'valencia-es'];
const THREE = ['porto', 'valencia-es', 'valencia-ve'];

describe('PlaceComparison exact row membership', () => {
  it('accepts distinct 2- and 3-place data unchanged', () => {
    expect(codes(TWO)).toEqual([]);
    expect(codes(THREE)).toEqual([]);
  });
  it('rejects an extra known but unselected place value', () => {
    const extra = FACTS.places.find((p) => !TWO.includes(p.id))!.id;
    expect(
      codes(TWO, (p) => p.rows[0]!.values.push({ ...p.rows[0]!.values[0]!, placeId: extra })),
    ).toContain('unselected_place_value');
  });
  it('rejects a duplicate value for a selected place', () => {
    expect(codes(TWO, (p) => p.rows[0]!.values.push({ ...p.rows[0]!.values[0]! }))).toContain(
      'duplicate_row_value',
    );
  });
  it('rejects a duplicate row key', () => {
    expect(codes(TWO, (p) => p.rows.push(structuredClone(p.rows[0]!)))).toContain(
      'duplicate_row_key',
    );
  });
  it('rejects a duplicate selected place', () => {
    expect(codes(TWO, (p) => p.places.push({ ...p.places[0]! }))).toContain('duplicate_place');
  });
  it('still reports incomplete_row for a genuinely missing value', () => {
    const c = codes(THREE, (p) => void p.rows[0]!.values.pop());
    expect(c).toContain('incomplete_row');
    expect(c).not.toContain('duplicate_row_value');
  });
});
