// F-06 lock integrity (SIE-176): a lock must name a stop in the plan, once. Recorded synthetic fixture, $0.
import { describe, expect, it } from 'vitest';
import { replan, ReplanInput, type ItineraryRequest } from './index.js';

const base: ItineraryRequest = {
  date: '2026-12-12',
  start: 'kings-cross',
  startTime: '10:00',
  adults: 1,
  childAges: [7, 9],
  stops: ['natural-history-museum', 'tate-modern'],
  budgetGbp: 30,
  budgetScope: 'combined',
};
const swap = { remove: 'natural-history-museum', add: 'science-museum' };
type Lock = { museumId: string; kind: 'slot' | 'museum' };
const input = (locks: Lock[]) => ({ plan: base, locks, ...swap });

const bad: [string, Lock[], string][] = [
  ['known museum outside the plan', [{ museumId: 'british-museum', kind: 'museum' }], 'not a stop'],
  ['unknown id', [{ museumId: 'no-such-museum', kind: 'slot' }], 'not a stop'],
  [
    'duplicate same kind',
    [
      { museumId: 'tate-modern', kind: 'slot' },
      { museumId: 'tate-modern', kind: 'slot' },
    ],
    'more than one lock',
  ],
  [
    'duplicate mixed kinds',
    [
      { museumId: 'tate-modern', kind: 'slot' },
      { museumId: 'tate-modern', kind: 'museum' },
    ],
    'more than one lock',
  ],
];

const invalidPlans: [string, string][] = [
  ['unknown stop', 'no-such-museum'],
  ['known non-museum stop', 'kings-cross'],
];

describe('replan lock integrity (F-06)', () => {
  for (const [label, stop] of invalidPlans) {
    const req = {
      plan: { ...base, stops: [stop, 'tate-modern'] },
      locks: [{ museumId: stop, kind: 'museum' as const }],
      ...swap,
      remove: 'tate-modern',
    };
    it(`rejects a lock on an ${label} in an invalid plan at the direct boundary`, () => {
      const r = replan(req);
      expect(r).toMatchObject({ error: expect.stringContaining('not a known museum') });
      expect(r).not.toHaveProperty('status');
      expect(r).not.toHaveProperty('locksKept');
    });
    it(`rejects a lock on an ${label} in an invalid plan at the tool schema`, () => {
      const r = ReplanInput.safeParse(req);
      expect(r.success).toBe(false);
      expect(r.error?.issues.map((i) => i.message).join()).toContain('not a known museum');
    });
  }

  it('swaps an unlocked stop in a 3-stop plan and keeps both distinct locks', () => {
    const req = {
      plan: { ...base, stops: ['natural-history-museum', 'tate-modern', 'british-museum'] },
      locks: [
        { museumId: 'tate-modern', kind: 'museum' as const },
        { museumId: 'british-museum', kind: 'museum' as const },
      ],
      ...swap,
    };
    expect(ReplanInput.safeParse(req).success).toBe(true);
    const r = replan(req);
    expect(r).toMatchObject({ status: 'ok' });
    if (!('locksKept' in r)) throw new Error('expected a diff');
    expect(r.locksKept.map((l) => l.id)).toEqual(['tate-modern', 'british-museum']);
  });

  for (const [label, locks, text] of bad) {
    it(`rejects ${label} at the direct boundary, with no diff or locksKept`, () => {
      const r = replan(input(locks));
      expect(r).toMatchObject({ error: expect.stringContaining(text) });
      expect(r).not.toHaveProperty('locksKept');
      expect(r).not.toHaveProperty('subtotals');
    });
    it(`rejects ${label} at the tool schema`, () => {
      const r = ReplanInput.safeParse(input(locks));
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.message).toContain(text);
    });
  }

  it('still keeps two valid distinct locks and reports both', () => {
    const locks: Lock[] = [
      { museumId: 'tate-modern', kind: 'slot' },
      { museumId: 'natural-history-museum', kind: 'museum' },
    ];
    expect(ReplanInput.safeParse(input(locks)).success).toBe(true);
    expect(replan(input(locks))).toMatchObject({
      status: 'conflict',
      reason: expect.stringContaining('locked (museum)'),
    });
    const ok = replan({ ...input(locks.slice(0, 1)), ...{ remove: 'natural-history-museum' } });
    expect(ok).toMatchObject({ status: 'ok', locksKept: [{ id: 'tate-modern', kind: 'slot' }] });
  });

  it('still swaps with no locks and keeps the subtotals', () => {
    const r = replan(input([]));
    expect(r).toMatchObject({ status: 'ok', locksKept: [] });
    if (!('subtotals' in r)) throw new Error('expected a diff');
    expect(r.subtotals.map((s) => s.line)).toEqual(['admission', 'transport', 'dayTotal']);
  });
});
