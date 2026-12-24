// F-04/F-23/PC-01 (SIE-182): the day total's certainty is derived from its parts. Recorded shapes only, $0.
import { describe, expect, it } from 'vitest';
import { costIssues, PlanConflict, PlanOptions } from './index.js';

type Status = 'known' | 'up_to' | 'unknown';
const line = (status: Status, amount: number | null) => ({ amount, status });
const codes = (
  a: Status,
  ap: number | null,
  t: Status,
  tp: number | null,
  d: Status,
  dp: number | null,
) =>
  costIssues({ admission: line(a, ap), transport: line(t, tp), dayTotal: line(d, dp) }, 'c').map(
    (i) => i.code,
  );

describe('day-total certainty (costIssues)', () => {
  it.each<[string, Status, Status, Status]>([
    ['known/known', 'known', 'known', 'known'],
    ['known/up_to', 'known', 'up_to', 'up_to'],
    ['up_to/known', 'up_to', 'known', 'up_to'],
    ['up_to/up_to', 'up_to', 'up_to', 'up_to'],
  ])('%s: correct status and sum is clean', (_n, a, t, d) => {
    expect(codes(a, 5, t, 6, d, 11)).toEqual([]);
  });

  it.each<[string, Status, Status, Status[]]>([
    ['known/known', 'known', 'known', ['up_to', 'unknown']],
    ['known/up_to', 'known', 'up_to', ['known', 'unknown']],
    ['up_to/known', 'up_to', 'known', ['known', 'unknown']],
    ['up_to/up_to', 'up_to', 'up_to', ['known', 'unknown']],
  ])('%s: wrong total status is total_status_mismatch', (_n, a, t, wrong) => {
    for (const d of wrong)
      expect(codes(a, 5, t, 6, d, d === 'unknown' ? null : 11)).toEqual(['total_status_mismatch']);
  });

  it('keeps arithmetic and rounding separate from status', () => {
    expect(codes('known', 5, 'up_to', 6, 'up_to', 12)).toEqual(['total_mismatch']);
    expect(codes('known', 5, 'known', 6, 'up_to', 12)).toEqual([
      'total_status_mismatch',
      'total_mismatch',
    ]);
    expect(codes('known', 0.1, 'known', 0.2, 'known', 0.3)).toEqual([]);
  });

  it('unknown in either part forces an unknown total with no amount', () => {
    for (const [a, ap, t, tp] of [
      ['unknown', null, 'known', 6],
      ['known', 5, 'unknown', null],
      ['unknown', null, 'up_to', 6],
      ['unknown', null, 'unknown', null],
    ] as [Status, number | null, Status, number | null][]) {
      expect(codes(a, ap, t, tp, 'unknown', null)).toEqual([]);
      for (const d of ['known', 'up_to'] as const)
        expect(codes(a, ap, t, tp, d, 11)).toEqual(['unknown_counted_as_known']);
    }
  });

  it('keeps unknown_amount_mismatch', () => {
    expect(codes('unknown', 5, 'known', 6, 'unknown', null)).toContain('unknown_amount_mismatch');
    expect(codes('known', null, 'known', 6, 'unknown', null)).toContain('unknown_amount_mismatch');
  });
});

describe('shared checks reach the new rule', () => {
  const sources = new Map([['s', { trust: 'tool_fact' }]]) as never;
  const cost = (d: Status, dp: number | null) => ({
    admission: line('known', 5),
    transport: line('up_to', 6),
    dayTotal: line(d, dp),
  });

  it('PlanOptions', () => {
    const run = (d: Status, dp: number | null) =>
      PlanOptions.check!(
        {
          options: [{ cost: cost(d, dp), budgetStatus: 'within', sourceRef: 's' }],
        } as never,
        sources,
      ).map((i) => [i.code, i.path]);
    expect(run('up_to', 11)).toEqual([]);
    expect(run('known', 11)).toEqual([['total_status_mismatch', 'options.0.cost.dayTotal']]);
    expect(run('unknown', null)).toEqual([['total_status_mismatch', 'options.0.cost.dayTotal']]);
  });

  it('PlanConflict', () => {
    const run = (d: Status, dp: number | null) =>
      PlanConflict.check!({ ...cost(d, dp) } as never, sources).map((i) => [i.code, i.path]);
    expect(run('up_to', 11)).toEqual([]);
    expect(run('known', 11)).toEqual([['total_status_mismatch', 'dayTotal']]);
    expect(run('unknown', null)).toEqual([['total_status_mismatch', 'dayTotal']]);
  });
});
