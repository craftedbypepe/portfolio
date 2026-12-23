// SIE-186: PlaceProfile.check validates recorded fact provenance against getPlace, never the model's own props.
import type { Source, SourceLookup } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, getPlace, habitatRuntime, PlaceProfile, toSource } from './domain.js';

type Props = Parameters<NonNullable<typeof PlaceProfile.check>>[0];
type FactProps = NonNullable<Props['facts']>[number];

const lookup = (overrides: Record<string, Partial<Source>> = {}): SourceLookup => {
  const map = new Map(
    FACTS.sources.map((s) => [s.id, { ...toSource(s.id), ...overrides[s.id] }] as const),
  );
  return { get: (id) => map.get(id) };
};

const porto = getPlace('porto')!;
const toFact = ({
  id: _i,
  placeId: _p,
  sourceId,
  ...f
}: (typeof porto.facts)[number]): FactProps => ({
  ...f,
  sourceRef: sourceId,
});
const profile = (patch: Partial<Props> = {}): Props => ({
  placeId: porto.id,
  name: porto.name,
  country: porto.country,
  summary: porto.summary,
  facts: porto.facts.map(toFact),
  sourceRef: porto.sourceId,
  ...patch,
});
const codes = (p: Props, sources = lookup()) => PlaceProfile.check!(p, sources).map((i) => i.code);
const withFact = (i: number, patch: Partial<FactProps>): Props =>
  profile({ facts: porto.facts.map((f, j) => (j === i ? { ...toFact(f), ...patch } : toFact(f))) });

describe('PlaceProfile recorded fact provenance', () => {
  it('accepts the getPlace-derived Porto profile, a subset, and no facts', () => {
    expect(codes(profile())).toEqual([]);
    expect(codes(profile({ facts: [toFact(porto.facts[2]!)] }))).toEqual([]);
    expect(codes(profile({ facts: [] }))).toEqual([]);
    const { facts: _f, ...noFacts } = profile();
    expect(codes(noFacts)).toEqual([]);
  });

  it('keeps country_scope_unlabelled', () => {
    const i = porto.facts.findIndex((f) => f.scope === 'country');
    expect(codes(withFact(i, { label: 'Price level' }))).toEqual(['country_scope_unlabelled']);
  });

  it('rejects an unknown place', () => {
    expect(codes(profile({ placeId: 'atlantis' }))).toEqual(['place_unknown']);
  });

  it('rejects a swapped real profile source', () => {
    expect(codes(profile({ sourceRef: 'src_fx_valencia_es' }))).toEqual(['place_source_mismatch']);
  });

  it('rejects unknown and cross-place fact keys', () => {
    expect(codes(withFact(0, { key: 'sunshine_hours' }))).toEqual(['fact_unknown']);
    const valencia = getPlace('valencia-es')!;
    const crossed = { ...toFact(valencia.facts[0]!), key: 'valencia_only_key' };
    expect(codes(profile({ facts: [crossed] }))).toEqual(['fact_unknown']);
  });

  it('rejects a duplicate key', () => {
    const first = toFact(porto.facts[0]!);
    expect(codes(profile({ facts: [first, first] }))).toEqual(['fact_key_duplicate']);
  });

  it.each([
    ['value', { value: 999 }],
    ['unit', { unit: 'inches' }],
    ['scope', { scope: 'country', label: 'Country rainfall' } as Partial<FactProps>],
    ['period', { period: '1991-2020' }],
  ] as const)('rejects a forged %s', (_n, patch) => {
    expect(codes(withFact(0, patch))).toEqual(['fact_mismatch']);
  });

  it('rejects a swapped real fact source', () => {
    expect(codes(withFact(0, { sourceRef: 'src_fx_mobility' }))).toEqual(['fact_source_mismatch']);
  });

  it('rejects untrusted matching sources', () => {
    const untrusted = { src_fx_climate_2024: { trust: 'retrieved_untrusted' as const } };
    expect(codes(profile(), lookup(untrusted))).toEqual([
      'fact_source_mismatch',
      'fact_source_mismatch',
    ]);
    expect(codes(profile(), lookup({ src_fx_porto: { trust: 'model_inference' } }))).toEqual([
      'place_source_mismatch',
    ]);
  });

  it('rejects unavailable matching sources through the generic gate, without duplicate issues here', () => {
    const gap = { src_fx_porto: { availability: 'gap' as const } };
    expect(codes(profile(), lookup(gap))).toEqual([]);
    const spec = {
      schemaVersion: '1.0',
      surfaceId: 'main',
      revision: 1,
      intent: { label: 'explore', confidence: 'high' },
      root: 'porto',
      nodes: [{ id: 'porto', type: 'PlaceProfile', props: profile() }],
      actions: [],
      sources: FACTS.sources.map((x) => ({
        ...toSource(x.id),
        ...(x.id === 'src_fx_porto' ? { availability: 'gap' } : {}),
      })),
    };
    const r = habitatRuntime().validate(spec);
    expect(r.ok).toBe(false);
    expect(r.ok ? [] : r.issues.map((i) => i.code)).toContain('source_unavailable');
  });
});
