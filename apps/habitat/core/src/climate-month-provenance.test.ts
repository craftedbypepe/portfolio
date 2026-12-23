// SIE-193 (F03/F05/F11/F16): every recorded ClimateProfile month must carry exactly the recorded rainfall, mean
// temperature and source (from getClimate), once, with a tool_fact source. Recorded fixture only, $0.
import type { Source, UINode, UISpec } from '@portfolio/genui';
import { validate } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, getClimate, habitatRuntime, toSource } from './domain.js';

const registry = habitatRuntime().registry;

const recorded = getClimate('porto');
if (!recorded || recorded.months.length < 2) throw new Error('fixture needs Porto climate months');

type Month = { month: string; rainMm: number; meanTempC: number; sourceRef: string };
const fromTool = (months = recorded.months): Month[] =>
  months.map(({ month, rainMm, meanTempC, sourceId }) => ({
    month,
    rainMm,
    meanTempC,
    sourceRef: sourceId,
  }));

const climateSourceIds = [...new Set(FACTS.climate.map((m) => m.sourceId))];
const otherSourceId = FACTS.sources.find((s) => !climateSourceIds.includes(s.id))?.id;
if (!otherSourceId) throw new Error('fixture needs a non-climate source');

const codes = (
  over: Record<string, unknown> = {},
  sources: Source[] = [...climateSourceIds, otherSourceId].map(toSource),
): string[] => {
  const node: UINode = {
    id: 'climate',
    type: 'ClimateProfile',
    props: {
      placeId: recorded.placeId,
      place: recorded.place,
      periodKind: recorded.periodKind,
      periodLabel: recorded.periodLabel,
      months: fromTool(),
      note: recorded.note,
      ...over,
    },
  };
  const spec: UISpec = {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'understand climate', confidence: 'high' },
    root: 'climate',
    nodes: [node],
    sources,
    actions: [],
  };
  const r = validate(registry, spec);
  return r.ok ? [] : r.issues.map((i) => i.code);
};

const first = fromTool()[0]!;
const withFirst = (patch: Partial<Month>) => ({ months: [{ ...first, ...patch }] });

describe('ClimateProfile recorded month provenance (SIE-193)', () => {
  it('accepts the real fixture rows of every recorded place, a subset and any order', () => {
    expect(codes()).toEqual([]);
    expect(codes({ months: fromTool().slice(1) })).toEqual([]);
    expect(codes({ months: fromTool().reverse() })).toEqual([]);
    for (const id of new Set(FACTS.climate.map((m) => m.placeId))) {
      const c = getClimate(id)!;
      expect(
        codes({
          placeId: c.placeId,
          place: c.place,
          periodLabel: c.periodLabel,
          months: fromTool(c.months),
        }),
        id,
      ).toEqual([]);
    }
  });

  it('rejects a duplicated recorded month, even with identical values', () => {
    expect(codes({ months: [...fromTool(), first] })).toEqual(['climate_month_duplicate']);
  });

  it('rejects mutated rainfall and temperature', () => {
    expect(codes(withFirst({ rainMm: first.rainMm + 1 }))).toEqual(['climate_rain_mismatch']);
    expect(codes(withFirst({ meanTempC: first.meanTempC + 0.1 }))).toEqual([
      'climate_temp_mismatch',
    ]);
    expect(codes(withFirst({ rainMm: first.rainMm + 1, meanTempC: first.meanTempC - 1 }))).toEqual([
      'climate_rain_mismatch',
      'climate_temp_mismatch',
    ]);
  });

  it('rejects a swapped source, even one that is a resolved tool_fact', () => {
    expect(codes(withFirst({ sourceRef: otherSourceId }))).toEqual(['climate_source_mismatch']);
  });

  it('rejects the recorded source when it is not tool_fact, but leaves unavailable sources to the generic gate', () => {
    const sid = first.sourceRef;
    const mk = (over: Partial<Source>): Source[] => [{ ...toSource(sid), ...over }];
    expect(codes({}, mk({ trust: 'retrieved_untrusted' }))).toContain('climate_source_untrusted');
    expect(codes({}, mk({ trust: 'model_inference' }))).toContain('climate_source_untrusted');
    for (const availability of ['null', 'gap'] as const)
      expect(codes({}, mk({ availability }))).not.toContain('climate_source_untrusted');
    // Unresolved: the generic gate reports it; this check adds nothing of its own.
    const unresolved = codes({}, []);
    expect(unresolved.length).toBeGreaterThan(0);
    expect(unresolved.filter((c) => c.startsWith('climate_'))).toEqual([]);
  });

  it('keeps the prior diagnostics unchanged', () => {
    expect(codes({ periodKind: 'normals', periodLabel: '1991–2020 normals' })).toEqual([
      'normals_unavailable',
    ]);
    expect(codes({ periodLabel: '2024' })).toEqual(['period_unlabelled']);
    expect(codes({ months: [{ ...first, month: '2023-12', rainMm: 999 }] })).toEqual([
      'month_outside_period',
    ]);
    const months = fromTool().map((m) => ({ ...m, month: m.month.replace('2024', '2025') }));
    const c = codes({ periodLabel: '2025 only', months });
    expect(c).toContain('period_unrecorded');
    expect(c).toContain('month_not_recorded');
    expect(c.filter((x) => x.startsWith('climate_'))).toEqual([]);
    expect(codes({ placeId: 'atlantis', place: 'Atlantis' })).toContain(
      'climate_place_unavailable',
    );
  });
});
