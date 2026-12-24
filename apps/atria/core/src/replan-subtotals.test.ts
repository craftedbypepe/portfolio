// F-06/F-04/F-23 (SIE-187): a ReplanDiff has exactly one admission, transport and dayTotal row, and each side
// of the diff obeys the cost rules. Recorded synthetic fixture and fixed shapes only, $0.
import { describe, expect, it } from 'vitest';
import { replan, ReplanDiff, type ItineraryRequest } from './index.js';

type Status = 'known' | 'up_to' | 'unknown';
type Line = { amount: number | null; status: Status };
type Name = 'admission' | 'transport' | 'dayTotal';
type Row = { line: Name; before: Line; after: Line };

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
const ln = (status: Status, amount: number | null): Line => ({ amount, status });
const row = (line: Name, before: Line, after: Line = before): Row => ({ line, before, after });
const rows = (): Row[] => [
  row('admission', ln('known', 0)),
  row('transport', ln('known', 6)),
  row('dayTotal', ln('known', 6)),
];
const run = (subtotals: Row[], extra: Record<string, unknown> = {}) =>
  ReplanDiff.check!(
    {
      title: 't',
      removed: [],
      added: [],
      subtotals,
      verdict: 'VALID',
      sourceRef: 's',
      ...extra,
    } as never,
    [] as never,
  ).map((i: { code: string; path: string }) => [i.code, i.path]);

describe('ReplanDiff subtotal integrity', () => {
  it('accepts the subtotals of an actual replan result', () => {
    const r = replan({
      plan: base,
      locks: [{ museumId: 'tate-modern', kind: 'slot' }],
      remove: 'natural-history-museum',
      add: 'science-museum',
    });
    if (!('subtotals' in r)) throw new Error('expected a diff');
    expect(run(r.subtotals)).toEqual([]);
  });

  it('accepts reordered rows', () => {
    const [a, t, d] = rows() as [Row, Row, Row];
    expect(run([d, a, t])).toEqual([]);
    expect(run([t, d, a])).toEqual([]);
  });

  it('reports a duplicated row at the repeat, once per code', () => {
    const [a, t, d] = rows() as [Row, Row, Row];
    expect(run([a, t, d, { ...t }])).toEqual([['duplicate_subtotal', 'subtotals.3.line']]);
    expect(run([a, a, d])).toEqual([
      ['duplicate_subtotal', 'subtotals.1.line'],
      ['missing_subtotal', 'subtotals'],
    ]);
  });

  it.each<[Name]>([['admission'], ['transport'], ['dayTotal']])('reports a missing %s row', (n) => {
    expect(run(rows().filter((r) => r.line !== n))).toEqual([['missing_subtotal', 'subtotals']]);
  });

  it('checks before and after independently and maps the path to the row and side', () => {
    const [a, t, d] = rows() as [Row, Row, Row];
    // Only `after` of the transport row is bad: known with no amount.
    expect(run([a, row('transport', ln('known', 6), ln('known', null)), d])).toEqual([
      ['unknown_amount_mismatch', 'subtotals.1.after'],
      // dayTotal arithmetic is skipped when an amount is null
    ]);
    // Only `before` of the dayTotal row is wrong; reordered so the index is not the line's usual place.
    expect(run([row('dayTotal', ln('known', 7), ln('known', 6)), a, t])).toEqual([
      ['total_mismatch', 'subtotals.0.before'],
    ]);
    // Both sides wrong give one issue per side.
    expect(run([a, t, row('dayTotal', ln('known', 7), ln('known', 5))])).toEqual([
      ['total_mismatch', 'subtotals.2.before'],
      ['total_mismatch', 'subtotals.2.after'],
    ]);
  });

  it('reports a null amount on a known line and an amount on an unknown line, per side', () => {
    const [, t, d] = rows() as [Row, Row, Row];
    expect(run([row('admission', ln('unknown', 3), ln('known', null)), t, d])).toEqual([
      ['unknown_amount_mismatch', 'subtotals.0.before'],
      ['unknown_counted_as_known', 'subtotals.2.before'],
      ['unknown_amount_mismatch', 'subtotals.0.after'],
    ]);
  });

  it('rejects arithmetic, unknown propagation and up_to errors in the total', () => {
    const [a, t] = rows() as [Row, Row];
    expect(run([a, t, row('dayTotal', ln('known', 6), ln('known', 9))])).toEqual([
      ['total_mismatch', 'subtotals.2.after'],
    ]);
    // unknown part counted as known in the total, on the after side only
    const unk = row('transport', ln('known', 6), ln('unknown', null));
    expect(run([a, unk, row('dayTotal', ln('known', 6), ln('known', 0))])).toEqual([
      ['unknown_counted_as_known', 'subtotals.2.after'],
    ]);
    // up_to part must make the total up_to
    const up = row('transport', ln('up_to', 6));
    expect(run([a, up, row('dayTotal', ln('known', 6))])).toEqual([
      ['total_status_mismatch', 'subtotals.2.before'],
      ['total_status_mismatch', 'subtotals.2.after'],
    ]);
  });

  it('accepts valid unknown and up_to totals', () => {
    const [a] = rows() as [Row];
    const unk = row('transport', ln('unknown', null));
    expect(run([a, unk, row('dayTotal', ln('unknown', null))])).toEqual([]);
    const up = row('transport', ln('up_to', 6), ln('unknown', null));
    expect(run([a, up, row('dayTotal', ln('up_to', 6), ln('unknown', null))])).toEqual([]);
  });

  it('still reports lock_violated and slot_lock_moved', () => {
    const locks = [
      { id: 'natural-history-museum', name: 'Natural History Museum', kind: 'museum' },
      { id: 'tate-modern', name: 'Tate Modern', kind: 'slot' },
    ];
    expect(
      run(rows(), {
        locks,
        removed: [{ id: 'natural-history-museum', name: 'Natural History Museum' }],
        retimed: [{ id: 'tate-modern', name: 'Tate Modern', from: '10:00', to: '11:00' }],
      }),
    ).toEqual([
      ['lock_violated', 'removed'],
      ['slot_lock_moved', 'retimed'],
    ]);
    // lock issues are additive to subtotal issues
    expect(
      run(rows().slice(0, 2), {
        locks,
        removed: [{ id: 'natural-history-museum', name: 'Natural History Museum' }],
      }),
    ).toEqual([
      ['missing_subtotal', 'subtotals'],
      ['lock_violated', 'removed'],
    ]);
  });
});
