// SIE-194 (F-02/F-03/F-23): PlanOptions.check validates each rendered stop against the recorded museums.
// Recorded fixture only. This checks stop identity and name, not linkage to the originating request.
import { describe, expect, it } from 'vitest';
import {
  checkItinerary,
  FACTS,
  PlanOptions,
  type ItineraryRequest,
  type ItineraryResult,
} from './index.js';

const req: ItineraryRequest = {
  date: '2026-12-12',
  start: 'kings-cross',
  startTime: '10:00',
  adults: 1,
  childAges: [7, 9],
  stops: ['natural-history-museum', 'science-museum'],
  budgetGbp: 30,
  budgetScope: 'combined',
};
const sources = {
  get: (id: string) =>
    id === 'src_fx_fares'
      ? ({ trust: 'tool_fact', availability: 'available' } as const)
      : undefined,
} as Parameters<NonNullable<typeof PlanOptions.check>>[1];

type Props = Parameters<NonNullable<typeof PlanOptions.check>>[0];
type Stop = Props['options'][number]['stops'][number];

const plan = (r: ItineraryRequest): ItineraryResult => {
  const res = checkItinerary(r);
  if ('error' in res) throw new Error(res.error);
  return res;
};
// Map actual checkItinerary output to the PlanOptions contract.
const propsFor = (r: ItineraryRequest, mutate?: (stops: Stop[]) => Stop[]): Props => {
  const res = plan(r);
  const stops = res.stops.map((s) => ({
    id: s.museumId,
    name: s.name,
    arrive: s.arrive,
    leave: s.leave,
  }));
  return {
    title: 'Plan',
    budgetScope: 'combined',
    options: [
      {
        id: res.planId,
        label: 'Option',
        stops: mutate ? mutate(stops) : stops,
        verdict: res.verdict === 'INVALID' ? 'UNVERIFIED' : res.verdict,
        cost: res.cost,
        budgetStatus: res.budget.status,
        sourceRef: 'src_fx_fares',
      },
    ],
  } as Props;
};
const codes = (p: Props) => PlanOptions.check!(p, sources).map((i) => i.code);

describe('PlanOptions stop integrity', () => {
  it('accepts actual checkItinerary stops', () => {
    expect(codes(propsFor(req))).toEqual([]);
  });

  it('accepts every recorded museum with its canonical name, in order (chunks of at most four)', () => {
    const all = FACTS.museums.map((m) => m.id);
    const seen: string[] = [];
    for (let k = 0; k < all.length; k += 4) {
      const chunk = all.slice(k, k + 4);
      const p = propsFor({ ...req, stops: chunk });
      expect(p.options[0]!.stops.map((s) => s.id)).toEqual(chunk);
      expect(p.options[0]!.stops.map((s) => s.name)).toEqual(
        chunk.map((id) => FACTS.museums.find((m) => m.id === id)!.name),
      );
      expect(codes(p)).toEqual([]);
      seen.push(...chunk);
    }
    expect(seen).toEqual(all);
  });

  it('accepts a legitimately repeated visit', () => {
    const p = propsFor({
      ...req,
      stops: ['science-museum', 'natural-history-museum', 'science-museum'],
    });
    expect(p.options[0]!.stops).toHaveLength(3);
    expect(codes(p)).toEqual([]);
  });

  it('rejects an unknown stop id', () => {
    const p = propsFor(req, (s) => [{ ...s[0]!, id: 'made-up-museum' }, s[1]!]);
    expect(PlanOptions.check!(p, sources)).toEqual([
      expect.objectContaining({ code: 'unknown_museum_stop', path: 'options.0.stops.0.id' }),
    ]);
  });

  it('rejects a known start place used as a stop', () => {
    const place = FACTS.places.find((x) => x.id === 'kings-cross')!;
    const p = propsFor(req, (s) => [{ ...s[0]!, id: place.id, name: place.name }, s[1]!]);
    expect(codes(p)).toEqual(['unknown_museum_stop']);
  });

  it('rejects a misleading name for a known museum, including a swapped museum name', () => {
    const p = propsFor(req, (s) => [{ ...s[0]!, name: 'Science Museum' }, s[1]!]);
    expect(PlanOptions.check!(p, sources)).toEqual([
      expect.objectContaining({ code: 'stop_name_mismatch', path: 'options.0.stops.0.name' }),
    ]);
    const near = propsFor(req, (s) => [s[0]!, { ...s[1]!, name: 'science museum' }]);
    expect(codes(near)).toEqual(['stop_name_mismatch']);
  });

  it('keeps the cost and source diagnostics unchanged', () => {
    const p = propsFor(req);
    p.options[0]!.cost.dayTotal = { amount: 99, status: 'known' };
    expect(codes(p)).toEqual(['total_mismatch']);
    const p2 = propsFor(req);
    expect(PlanOptions.check!(p2, { get: () => undefined }).map((i) => i.code)).toEqual([
      'cost_without_tool_source',
    ]);
    const p3 = propsFor(req);
    p3.options[0]!.budgetStatus = 'over';
    expect(codes(p3)).toEqual(['over_budget_option']);
  });
});
