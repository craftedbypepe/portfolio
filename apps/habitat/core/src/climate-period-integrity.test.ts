// SIE-180 (F05/F16): ClimateProfile must agree with the recorded climate data. Normals only when built (they are
// not), otherwise an explicit "2024 only" over months recorded for that place. Recorded fixture only, $0.
import type { UINode, UISpec } from '@portfolio/genui';
import { validate } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, getClimate, habitatRuntime, toSource } from './domain.js';

const registry = habitatRuntime().registry;

const recorded = getClimate('porto');
if (!recorded) throw new Error('fixture has no Porto climate');

type Month = { month: string; rainMm: number; meanTempC: number; sourceRef: string };
const fromTool = (months = recorded.months): Month[] =>
  months.map(({ month, rainMm, meanTempC, sourceId }) => ({
    month,
    rainMm,
    meanTempC,
    sourceRef: sourceId,
  }));

const codes = (over: Record<string, unknown> = {}, sourceIds?: string[]): string[] => {
  const props = {
    placeId: recorded.placeId,
    place: recorded.place,
    periodKind: recorded.periodKind,
    periodLabel: recorded.periodLabel,
    months: fromTool(),
    note: recorded.note,
    ...over,
  };
  const node: UINode = { id: 'climate', type: 'ClimateProfile', props };
  const ids = sourceIds ?? [...new Set(FACTS.climate.map((m) => m.sourceId))];
  const spec: UISpec = {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'understand climate', confidence: 'high' },
    root: 'climate',
    nodes: [node],
    sources: ids.map(toSource),
    actions: [],
  };
  const r = validate(registry, spec);
  return r.ok ? [] : r.issues.map((i) => i.code);
};

describe('ClimateProfile recorded period availability (SIE-180)', () => {
  it('accepts a profile built from getClimate, and a partial subset of recorded months', () => {
    expect(codes()).toEqual([]);
    expect(codes({ months: fromTool(recorded.months.slice(0, 1)) })).toEqual([]);
  });

  it('accepts every recorded place that has months', () => {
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

  it('rejects normals relabelled from 2024 months, labelled or not', () => {
    expect(codes({ periodKind: 'normals', periodLabel: '1991–2020 normals' })).toContain(
      'normals_unavailable',
    );
    expect(codes({ periodKind: 'normals' })).toContain('normals_unavailable');
  });

  it('rejects a coherent but unrecorded year (months and label agree on 2025)', () => {
    const months = fromTool().map((m) => ({ ...m, month: m.month.replace('2024', '2025') }));
    const c = codes({ periodLabel: '2025 only', months });
    expect(c).toContain('period_unrecorded');
    expect(c).toContain('month_not_recorded');
    expect(c).not.toContain('month_outside_period');
  });

  it('rejects unknown places and places with no recorded climate data', () => {
    expect(codes({ placeId: 'atlantis', place: 'Atlantis' })).toContain(
      'climate_place_unavailable',
    );
    const noData = FACTS.places.find((p) => !FACTS.climate.some((m) => m.placeId === p.id));
    expect(noData, 'fixture has a place without climate months').toBeDefined();
    expect(codes({ placeId: noData!.id, place: noData!.name })).toContain(
      'climate_place_unavailable',
    );
  });

  it('rejects a 2024 month not recorded for that place', () => {
    const have = new Set(recorded.months.map((m) => m.month));
    const unrecordedMonth = Array.from(
      { length: 12 },
      (_, i) => `2024-${String(i + 1).padStart(2, '0')}`,
    ).find((m) => !have.has(m));
    if (!unrecordedMonth) throw new Error('fixture records every 2024 month for Porto');
    const absent = {
      month: unrecordedMonth,
      rainMm: 5,
      meanTempC: 22,
      sourceRef: recorded.months[0]!.sourceId,
    };
    expect(recorded.months.some((m) => m.month === absent.month)).toBe(false);
    expect(codes({ months: [...fromTool(), absent] })).toEqual(['month_not_recorded']);
  });

  it('keeps period_unlabelled and month_outside_period', () => {
    expect(codes({ periodLabel: '2024' })).toContain('period_unlabelled');
    const outside = { ...fromTool()[0]!, month: '2023-12' };
    expect(codes({ months: [outside] })).toEqual(['month_outside_period']);
  });
});
