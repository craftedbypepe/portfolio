// SIE-190 / F06, F09, F11: PlaceComparison rows must equal comparePlaces' recorded rows (unit/scope/period, each
// place's value and source). Valid specs are built from comparePlaces over the recorded fixture; each case mutates
// one thing. Offline, $0.
import type { Source, SourceLookup } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { comparePlaces, FACTS, PlaceComparison, toSource } from './domain.js';

type Props = Parameters<NonNullable<typeof PlaceComparison.check>>[0];

const lookup = (overrides: Record<string, Partial<Source>> = {}): SourceLookup => {
  const map = new Map(
    FACTS.sources.map((s) => [s.id, { ...toSource(s.id), ...overrides[s.id] }] as const),
  );
  return { get: (id) => map.get(id) };
};

const build = (ids: string[]): Props => {
  const c = comparePlaces(ids);
  if ('error' in c) throw new Error('fixture comparison failed');
  return {
    title: 'Comparison',
    places: c.places,
    rows: c.rows.map(({ values, ...r }) => ({
      ...r,
      values: values.map(({ sourceId, ...v }) => ({ ...v, sourceRef: sourceId })),
    })),
  };
};

const codes = (p: Props, sources = lookup()) =>
  PlaceComparison.check!(p, sources).map((i) => i.code);
const mutated = (ids: string[], f: (p: Props) => void) => {
  const p = build(ids);
  f(p);
  return p;
};

const TWO = ['porto', 'valencia-es'];
const THREE = ['porto', 'valencia-es', 'valencia-ve'];

describe('PlaceComparison recorded row provenance', () => {
  it('accepts recorded 2- and 3-place comparisons, row subsets and reordered rows', () => {
    expect(codes(build(TWO))).toEqual([]);
    expect(codes(build(THREE))).toEqual([]);
    expect(codes(mutated(THREE, (p) => void p.rows.splice(1)))).toEqual([]);
    expect(codes(mutated(THREE, (p) => void p.rows.reverse()))).toEqual([]);
    expect(codes(mutated(TWO, (p) => void p.rows.forEach((r) => r.values.reverse())))).toEqual([]);
  });

  it('rejects an unknown selected place', () => {
    const p = mutated(TWO, (x) => {
      x.places[1] = { id: 'atlantis', name: 'Atlantis' };
      x.rows.forEach((r) => (r.values[1]!.placeId = 'atlantis'));
    });
    expect(codes(p)).toEqual(['place_unknown']);
  });

  it('rejects an invented row', () => {
    const p = mutated(TWO, (x) => x.rows.push({ ...structuredClone(x.rows[0]!), key: 'sunshine' }));
    expect(codes(p)).toEqual(['comparison_row_unknown']);
  });

  it('rejects a fabricated VE transit row that restores an omitted metric', () => {
    const c = comparePlaces(THREE);
    if ('error' in c) throw new Error('fixture comparison failed');
    const omitted = c.omitted.find((o) => /transit/i.test(`${o.key} ${o.label}`));
    expect(omitted).toBeDefined();
    const donor = FACTS.facts.find((f) => f.key === omitted!.key && f.placeId !== 'valencia-ve')!;
    const p = mutated(THREE, (x) =>
      x.rows.push({
        key: omitted!.key,
        label: omitted!.label,
        unit: donor.unit,
        scope: donor.scope,
        period: donor.period,
        values: x.places.map((pl) => ({
          placeId: pl.id,
          value: donor.value,
          sourceRef: donor.sourceId,
        })),
      }),
    );
    expect(codes(p)).toContain('comparison_row_unknown');
  });

  it.each([
    ['unit', { unit: 'furlongs' }],
    ['scope', { scope: 'country', label: 'Country-level figure' } as const],
    ['period', { period: '1991-2020' }],
  ])('rejects a changed %s', (_n, patch) => {
    expect(codes(mutated(TWO, (p) => Object.assign(p.rows[0]!, patch)))).toEqual([
      'comparison_row_mismatch',
    ]);
  });

  it('rejects a changed value', () => {
    expect(codes(mutated(TWO, (p) => void (p.rows[0]!.values[0]!.value += 1)))).toEqual([
      'comparison_value_mismatch',
    ]);
  });

  it('rejects swapped numbers even with an internally consistent claim', () => {
    const p = mutated(TWO, (x) => {
      const [a, b] = x.rows[0]!.values;
      [a!.value, b!.value] = [b!.value, a!.value];
      const winner = a!.value > b!.value ? a! : b!;
      x.claims = [{ placeId: winner.placeId, key: x.rows[0]!.key, direction: 'highest' }];
    });
    const out = codes(p);
    expect(out).toEqual(['comparison_value_mismatch', 'comparison_value_mismatch']);
    expect(out).not.toContain('claim_contradicts_values');
  });

  it('rejects a wrong known source and an untrusted source', () => {
    const other = FACTS.sources.find((s) => s.id !== build(TWO).rows[0]!.values[0]!.sourceRef)!;
    expect(codes(mutated(TWO, (p) => void (p.rows[0]!.values[0]!.sourceRef = other.id)))).toEqual([
      'comparison_source_mismatch',
    ]);
    const ref = build(TWO).rows[0]!.values[0]!.sourceRef;
    expect(codes(build(TWO), lookup({ [ref]: { trust: 'retrieved_untrusted' } }))).toContain(
      'comparison_source_mismatch',
    );
  });

  it('keeps membership, rent, country wording and claim checks', () => {
    expect(codes(mutated(TWO, (p) => void p.rows[0]!.values.pop()))).toEqual(['incomplete_row']);
    expect(codes(mutated(TWO, (p) => void (p.rows[0]!.key = 'rent_index')))).toEqual([
      'rent_in_shared_column',
    ]);
    expect(codes(mutated(TWO, (p) => void p.rows.push(structuredClone(p.rows[0]!))))).toEqual([
      'duplicate_row_key',
    ]);
    const bad = mutated(TWO, (p) => {
      const [a, b] = p.rows[0]!.values;
      p.claims = [
        {
          placeId: a!.value > b!.value ? b!.placeId : a!.placeId,
          key: p.rows[0]!.key,
          direction: 'highest',
        },
      ];
    });
    expect(codes(bad)).toEqual(['claim_contradicts_values']);
  });
});
