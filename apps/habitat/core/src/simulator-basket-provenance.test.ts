// SIE-197 (F07/G3/F11): LifestyleSimulator must carry the recorded place name and exactly the recorded scaled basket
// lines (key, label, amountMinor, basis, basket source) from simulateBudget, with rent user-entered or missing.
// Recorded fixture only, $0.
import type { Source, UINode, UISpec } from '@portfolio/genui';
import { validate } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, habitatRuntime, simulateBudget, toSource } from './domain.js';

const registry = habitatRuntime().registry;

type Line = {
  key: string;
  label: string;
  amountMinor?: number;
  basis: 'user' | 'scaled' | 'missing';
  sourceRef?: string;
};
type Scenario = {
  placeId: string;
  place: string;
  incomeMinor: number;
  lines: Line[];
  totalMinor: number;
  complete: boolean;
  remainingMinor?: number;
};

const basketPlaces = FACTS.baskets.map((b) => b.placeId);
if (basketPlaces.length < 2) throw new Error('fixture needs two baskets');
const basketSourceId = FACTS.baskets[0]!.sourceId;
const otherToolSourceId = FACTS.sources.find((s) => s.id !== basketSourceId)?.id;
if (!otherToolSourceId) throw new Error('fixture needs a second source');

const scenario = (placeId: string, rentEur?: number): Scenario => {
  const r = simulateBudget({
    placeIds: [placeId],
    monthlyIncomeCad: 4000,
    ...(rentEur === undefined ? {} : { rentEurByPlace: { [placeId]: rentEur } }),
  });
  if ('error' in r) throw new Error(String(r.error));
  // The node carries the tool's lines with sourceId renamed to sourceRef; `missing` is tool-only.
  const {
    missing: _missing,
    lines,
    ...rest
  } = r.scenarios[0]! as unknown as Omit<Scenario, 'lines'> & {
    missing: string[];
    lines: (Line & { sourceId?: string })[];
  };
  return {
    ...rest,
    lines: lines.map(({ sourceId, ...l }) => ({
      ...l,
      ...(sourceId ? { sourceRef: sourceId } : {}),
    })),
  };
};

const untrusted: Source = {
  ...toSource(basketSourceId),
  id: 'src_model_estimate',
  tool: 'model',
  trust: 'model_inference',
};

const codes = (
  s: Scenario,
  sources: Source[] = [...new Set([basketSourceId, otherToolSourceId, FACTS.fx.sourceId])]
    .map(toSource)
    .concat(untrusted),
): string[] => {
  const node: UINode = {
    id: 'sim',
    type: 'LifestyleSimulator',
    props: {
      title: 'Budget',
      currency: 'CAD',
      homeBasis: 'Hypothetical Montréal basket (assumed; no home city given)',
      ...s,
    },
  };
  const spec: UISpec = {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'simulate budget', confidence: 'high' },
    root: 'sim',
    nodes: [node],
    sources,
    actions: [],
  };
  const r = validate(registry, spec);
  return r.ok ? [] : r.issues.map((i) => i.code).sort();
};

/** Replace line `key`, then recompute the total so the sums stay self-consistent. */
const patchLine = (s: Scenario, key: string, patch: Partial<Line>): Scenario =>
  resum({ ...s, lines: s.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
const resum = (s: Scenario): Scenario => {
  const totalMinor = s.lines.reduce((t, l) => t + (l.amountMinor ?? 0), 0);
  return {
    ...s,
    totalMinor,
    ...(s.complete ? { remainingMinor: s.incomeMinor - totalMinor } : {}),
  };
};

describe('LifestyleSimulator recorded basket provenance (SIE-197)', () => {
  it.each(basketPlaces)(
    'accepts actual simulateBudget output for %s, with and without rent',
    (id) => {
      expect(codes(scenario(id))).toEqual([]);
      expect(codes(scenario(id, 800))).toEqual([]);
    },
  );

  it('accepts reordered rows', () => {
    const s = scenario(basketPlaces[0]!, 800);
    expect(codes({ ...s, lines: [...s.lines].reverse() })).toEqual([]);
  });

  it('rejects unknown and mislabelled places', () => {
    const s = scenario(basketPlaces[0]!);
    expect(codes({ ...s, placeId: 'atlantis' })).toEqual(['simulator_place_unknown']);
    expect(codes({ ...s, placeId: 'valencia-ve' })).toEqual(['simulator_place_unknown']);
    expect(codes({ ...s, place: 'Lisbon' })).toEqual(['simulator_place_mismatch']);
    const other = FACTS.places.find((p) => p.id !== s.placeId && basketPlaces.includes(p.id))!;
    expect(codes({ ...s, place: other.name })).toEqual(
      other.name === s.place ? [] : ['simulator_place_mismatch'],
    );
  });

  it('rejects duplicate, missing and unknown basket keys and a missing or duplicate rent line', () => {
    const s = scenario(basketPlaces[0]!);
    const first = s.lines[0]!;
    expect(codes(resum({ ...s, lines: [...s.lines, first] }))).toEqual([
      'simulator_line_duplicate',
    ]);
    expect(codes(resum({ ...s, lines: s.lines.slice(1) }))).toEqual(['simulator_line_missing']);
    const noRent = s.lines.filter((l) => l.key !== 'rent');
    expect(codes(resum({ ...s, lines: noRent, complete: true }))).toEqual([
      'simulator_rent_missing',
    ]);
    const rent = s.lines.find((l) => l.key === 'rent')!;
    expect(codes(resum({ ...s, lines: [...s.lines, rent] }))).toEqual(['simulator_line_duplicate']);
    const extra: Line = { ...first, key: 'holidays' };
    expect(codes(resum({ ...s, lines: [...s.lines, extra] }))).toEqual(['simulator_line_unknown']);
    expect(codes(patchLine(s, first.key, { key: 'holidays' }))).toEqual([
      'simulator_line_missing',
      'simulator_line_unknown',
    ]);
  });

  it('rejects a changed label, basis or amount even when the total is recomputed', () => {
    const s = scenario(basketPlaces[0]!, 800);
    const first = s.lines[0]!;
    expect(codes(patchLine(s, first.key, { label: 'Groceries (cheap)' }))).toEqual([
      'simulator_line_label_mismatch',
    ]);
    expect(codes(patchLine(s, first.key, { amountMinor: first.amountMinor! + 100 }))).toEqual([
      'simulator_line_amount_mismatch',
    ]);
    expect(codes(patchLine(s, 'rent', { basis: 'scaled', sourceRef: basketSourceId }))).toEqual([
      'simulator_rent_scaled',
    ]);
  });

  it('rejects a swapped trusted source', () => {
    const s = scenario(basketPlaces[0]!);
    const first = s.lines[0]!;
    expect(codes(patchLine(s, first.key, { sourceRef: otherToolSourceId }))).toEqual([
      'simulator_line_source_mismatch',
    ]);
  });

  it('keeps the original-only diagnostic for an untrusted source (HAB-N-SCALED-UNTRUSTED shape)', () => {
    const s = scenario(basketPlaces[0]!);
    const first = s.lines[0]!;
    expect(codes(patchLine(s, first.key, { sourceRef: 'src_model_estimate' }))).toEqual([
      'scaled_without_tool_source',
    ]);
  });

  it('still rejects unrelated forged fields when the source is untrusted', () => {
    const s = scenario(basketPlaces[0]!);
    const first = s.lines[0]!;
    expect(
      codes(
        patchLine(s, first.key, {
          sourceRef: 'src_model_estimate',
          amountMinor: first.amountMinor! + 1,
          label: 'Forged',
        }),
      ),
    ).toEqual([
      'scaled_without_tool_source',
      'simulator_line_amount_mismatch',
      'simulator_line_label_mismatch',
    ]);
    expect(
      codes({ ...patchLine(s, first.key, { sourceRef: 'src_model_estimate' }), place: 'X' }),
    ).toEqual(['scaled_without_tool_source', 'simulator_place_mismatch']);
  });

  it('retains the existing sum, completeness and remaining negatives', () => {
    const s = scenario(basketPlaces[0]!, 800);
    expect(codes({ ...s, totalMinor: s.totalMinor + 1 })).toContain('simulator_total_mismatch');
    expect(codes({ ...s, complete: false })).toContain('simulator_complete_mismatch');
    expect(codes({ ...s, remainingMinor: 0 })).toContain('simulator_remaining_mismatch');
    const m = scenario(basketPlaces[0]!);
    expect(codes({ ...m, remainingMinor: 1 })).toContain('remaining_while_incomplete');
  });
});
