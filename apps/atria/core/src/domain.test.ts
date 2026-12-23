// Atria deterministic engines at $0: the itinerary validator, the cost engine and the swap, over the synthetic
// Phase 4 fixture. These are the numbers the live cases expect the model to copy, never to compute.
import { describe, expect, it } from 'vitest';
import {
  atriaRuntime,
  checkItinerary,
  costIssues,
  FACTS,
  replan,
  type ItineraryRequest,
  type ItineraryResult,
} from './index.js';

const base: ItineraryRequest = {
  date: '2026-12-12', // a Saturday: off-peak all day
  start: 'kings-cross',
  startTime: '10:00',
  adults: 1,
  childAges: [7, 9],
  stops: ['natural-history-museum', 'science-museum'],
  budgetGbp: 30,
  budgetScope: 'combined',
};
const ok = (r: ReturnType<typeof checkItinerary>): ItineraryResult => {
  if ('error' in r) throw new Error(r.error);
  return r;
};

describe('Atria fixture', () => {
  it('every source is labelled a Phase 4 fixture, unverified', () => {
    for (const s of FACTS.sources) expect(s.title).toContain('Phase 4 fixture, unverified');
    expect(FACTS.note).toMatch(/synthetic/i);
  });

  it('the runtime registers the three Atria extensions on top of the core registry', () => {
    const types = [...atriaRuntime().registry.components.keys()];
    expect(types).toEqual(expect.arrayContaining(['PlanOptions', 'ReplanDiff', 'PlanConflict']));
  });
});

describe('checkItinerary (F-23 validator, F-04 cost engine)', () => {
  it('J1: free admission and £6.00 transport, kept as separate lines, VALID within £30', () => {
    const r = ok(checkItinerary(base));
    expect(r.verdict).toBe('VALID');
    expect(r.stops.map((s) => [s.museumId, s.arrive, s.leave])).toEqual([
      ['natural-history-museum', '10:30', '12:00'],
      ['science-museum', '12:05', '13:35'],
    ]);
    expect(r.cost).toMatchObject({
      admission: { amount: 0, status: 'known' },
      transport: { amount: 6, status: 'known' },
      dayTotal: { amount: 6, status: 'known' },
    });
    expect(r.costText).toBe(
      'Admission: £0.00 (free entry) | Transport: £6.00 | Day total (for information): £6.00',
    );
  });

  it('adds max(5 min, 15%) to tube legs and nothing to walking legs', () => {
    const r = ok(checkItinerary(base));
    expect(r.legs.map((l) => l.minutes)).toEqual([30, 5, 30]);
  });

  it('prices legs in the weekday peak window at the peak fare', () => {
    const r = ok(checkItinerary({ ...base, date: '2026-12-14', startTime: '09:00' }));
    expect(r.legs[0]).toMatchObject({ peak: true, fareEach: 3.6 });
    expect(r.legs[2]).toMatchObject({ peak: false, fareEach: 3 });
  });

  it('J2: a £0 budget under combined scope is INVALID because transport still costs', () => {
    const r = ok(checkItinerary({ ...base, start: 'paddington', budgetGbp: 0 }));
    expect(r.verdict).toBe('INVALID');
    expect(r.budget.status).toBe('over');
    expect(r.cost.transport.amount).toBe(6);
  });

  it('J2: no museum is reachable for £0 from Paddington, so the live case can only be a PlanConflict', () => {
    for (const m of FACTS.museums)
      expect(
        ok(checkItinerary({ ...base, start: 'paddington', budgetGbp: 0, stops: [m.id] })).verdict,
      ).toBe('INVALID');
  });

  it('J2 fixes: admission-only scope passes and still shows transport; a South Kensington walk day is genuinely £0', () => {
    const adm = ok(
      checkItinerary({
        ...base,
        start: 'paddington',
        budgetGbp: 0,
        budgetScope: 'admission_only',
      }),
    );
    expect(adm.verdict).toBe('VALID');
    expect(adm.cost.transport.amount).toBe(6);
    const walk = ok(checkItinerary({ ...base, start: 'south-kensington', budgetGbp: 0 }));
    expect(walk).toMatchObject({ verdict: 'VALID', cost: { dayTotal: { amount: 0 } } });
  });

  it('an unknown fare stays unknown, never £0, and makes the plan UNVERIFIED', () => {
    const r = ok(checkItinerary({ ...base, childAges: [7, 13] }));
    expect(r.cost.transport).toMatchObject({ amount: null, status: 'unknown' });
    expect(r.cost.dayTotal).toMatchObject({ amount: null, status: 'unknown' });
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.costText).toContain('Transport: unknown');
  });

  it('a CONFLICT hours record makes the plan UNVERIFIED with "check before you go"', () => {
    const r = ok(checkItinerary({ ...base, stops: ['british-museum', 'national-gallery'] }));
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.checks).toContainEqual({
      check: 'hours',
      result: 'unknown',
      detail: 'British Museum: hours CONFLICT, check before you go',
    });
  });

  it('fails closures, last entry, the child limit and the end-by time', () => {
    const fails = (req: Partial<ItineraryRequest>) =>
      ok(checkItinerary({ ...base, ...req }))
        .checks.filter((c) => c.result === 'fail')
        .map((c) => c.check);
    expect(fails({ date: '2026-12-25' })).toContain('closures');
    expect(fails({ startTime: '16:45' })).toContain('last_entry');
    expect(fails({ childAges: [3, 4, 5, 6, 7] })).toContain('child_limit');
    expect(fails({ endTime: '13:00' })).toContain('end_by');
  });

  it('returns an error, not a guess, for an unknown start point', () => {
    expect(checkItinerary({ ...base, start: 'hotel' })).toMatchObject({
      error: expect.stringContaining('hotel'),
    });
  });
});

describe('checkItinerary stop validation (SIE-166)', () => {
  const placeId = FACTS.places[0]!.id;
  it('rejects a place-only stop instead of returning an empty itinerary', () => {
    expect(checkItinerary({ ...base, stops: [placeId] })).toMatchObject({
      error: expect.stringContaining(placeId),
    });
  });
  it('rejects a mixed museum/place list instead of dropping the place', () => {
    expect(checkItinerary({ ...base, stops: ['natural-history-museum', placeId] })).toMatchObject({
      error: expect.stringContaining(placeId),
    });
  });
  it('rejects an unknown stop id', () => {
    expect(checkItinerary({ ...base, stops: ['natural-history-museum', 'nowhere'] })).toMatchObject(
      {
        error: expect.stringContaining('nowhere'),
      },
    );
  });
  it('a valid museum itinerary keeps its cost and return leg', () => {
    const r = ok(checkItinerary(base));
    expect(r.stops).toHaveLength(2);
    expect(r.cost.transport).toMatchObject({ amount: 6, status: 'known' });
    expect(r.cost.dayTotal).toMatchObject({ amount: 6, status: 'known' });
  });
});

describe('replan (F-06)', () => {
  const plan = { ...base, stops: ['natural-history-museum', 'tate-modern'] };

  it('swaps a stop, keeps the Tate Modern slot lock in place and reports the change per cost line', () => {
    const r = replan({
      plan,
      locks: [{ museumId: 'tate-modern', kind: 'slot' }],
      remove: 'natural-history-museum',
      add: 'science-museum',
    });
    expect(r).toMatchObject({
      status: 'ok',
      removed: [{ id: 'natural-history-museum' }],
      added: [{ id: 'science-museum' }],
      retimed: [],
      locksKept: [{ id: 'tate-modern', kind: 'slot' }],
    });
    if (!('subtotals' in r)) throw new Error('expected a diff');
    expect(r.subtotals.map((s) => [s.line, s.before.amount, s.after.amount])).toEqual([
      ['admission', 0, 0],
      ['transport', 9, 9],
      ['dayTotal', 9, 9],
    ]);
  });

  it('refuses to remove a locked stop', () => {
    expect(
      replan({
        plan,
        locks: [{ museumId: 'tate-modern', kind: 'museum' }],
        remove: 'tate-modern',
        add: 'science-museum',
      }),
    ).toMatchObject({ status: 'conflict' });
  });

  it('refuses a swap that would move a slot lock', () => {
    const r = replan({
      plan: { ...plan, stops: ['natural-history-museum', 'british-museum'] },
      locks: [{ museumId: 'british-museum', kind: 'slot' }],
      remove: 'natural-history-museum',
      add: 'national-gallery',
    });
    expect(r).toMatchObject({ status: 'conflict', reason: expect.stringContaining('slot lock') });
  });
});

describe('cost rules on components (PC-01)', () => {
  const known = (amount: number) => ({ amount, status: 'known' as const });
  it('accepts a consistent breakdown and flags unknown-as-£0 and a wrong total', () => {
    expect(
      costIssues({ admission: known(0), transport: known(6), dayTotal: known(6) }, 'c'),
    ).toEqual([]);
    expect(
      costIssues(
        {
          admission: known(0),
          transport: { amount: null, status: 'unknown' },
          dayTotal: known(0),
        },
        'c',
      ).map((i) => i.code),
    ).toEqual(['unknown_counted_as_known']);
    expect(
      costIssues({ admission: known(0), transport: known(6), dayTotal: known(0) }, 'c').map(
        (i) => i.code,
      ),
    ).toEqual(['total_mismatch']);
    expect(
      costIssues(
        { admission: known(0), transport: { amount: 0, status: 'unknown' }, dayTotal: known(0) },
        'c',
      ).map((i) => i.code),
    ).toContain('unknown_amount_mismatch');
  });
});
