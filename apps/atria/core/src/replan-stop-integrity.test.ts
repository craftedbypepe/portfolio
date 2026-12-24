// SIE-204 (F-02/F-06/F-23): ReplanDiff.check validates removed, added, retimed and locks identities against the
// recorded museums. Recorded fixture only. Identity only: no request linkage, timing or lock completeness.
import { describe, expect, it } from 'vitest';
import { FACTS, replan, ReplanDiff, type ReplanRequest } from './index.js';

const NHM = { id: 'natural-history-museum', name: 'Natural History Museum' };
const SCI = { id: 'science-museum', name: 'Science Museum' };
const TATE = { id: 'tate-modern', name: 'Tate Modern' };

const base = {
  date: '2026-12-12',
  start: 'kings-cross',
  startTime: '10:00',
  adults: 1,
  childAges: [7, 9],
  stops: ['natural-history-museum', 'tate-modern'],
  budgetGbp: 30,
  budgetScope: 'combined',
} as const;
const request: ReplanRequest = {
  plan: { ...base, stops: [...base.stops], childAges: [...base.childAges] },
  locks: [{ museumId: 'tate-modern', kind: 'slot' }],
  remove: 'natural-history-museum',
  add: 'science-museum',
} as ReplanRequest;

type Props = Parameters<NonNullable<typeof ReplanDiff.check>>[0];

// Map actual successful replan output to the ReplanDiff component props.
const propsFor = (req: ReplanRequest = request): Props => {
  const res = replan(req);
  if (!('status' in res) || res.status !== 'ok') throw new Error('expected a successful replan');
  return {
    title: 'Replan',
    removed: res.removed,
    added: res.added,
    retimed: res.retimed,
    locks: res.locksKept,
    subtotals: res.subtotals,
    verdict: res.after.verdict === 'INVALID' ? 'UNVERIFIED' : res.after.verdict,
    sourceRef: 'src_fx_fares',
  } as Props;
};
const run = (p: Props) => ReplanDiff.check!(p, [] as never);
const codes = (p: Props) => run(p).map((i) => [i.code, i.path]);

describe('ReplanDiff stop integrity', () => {
  it('accepts actual recorded replan output', () => {
    const p = propsFor();
    expect(p.removed).toEqual([NHM]);
    expect(p.added).toEqual([SCI]);
    expect(p.locks).toEqual([{ ...TATE, kind: 'slot' }]);
    expect(codes(p)).toEqual([]);
  });

  it('accepts valid absent optional arrays', () => {
    const { retimed: _r, locks: _l, ...rest } = propsFor();
    expect(codes(rest as Props)).toEqual([]);
  });

  it('accepts every recorded museum with its canonical name in all four groups', () => {
    for (const m of FACTS.museums) {
      const p = {
        ...propsFor(),
        removed: [{ id: m.id, name: m.name }],
        added: [{ id: m.id, name: m.name }],
        retimed: [{ id: m.id, name: m.name, from: '10:00', to: '11:00' }],
        locks: [{ id: m.id, name: m.name, kind: 'museum' }],
      } as Props;
      expect(
        codes(p).filter(([c]) => c === 'unknown_museum_stop' || c === 'stop_name_mismatch'),
      ).toEqual([]);
    }
  });

  const retime = { from: '10:00', to: '11:00' };
  const groups = {
    removed: (s: object) => ({ removed: [s] }),
    added: (s: object) => ({ added: [s] }),
    retimed: (s: object) => ({ retimed: [{ ...s, ...retime }] }),
    locks: (s: object) => ({ locks: [{ ...s, kind: 'museum' }] }),
  } as const;

  for (const [group, make] of Object.entries(groups)) {
    describe(group, () => {
      const withRow = (s: object) => ({ ...propsFor(), ...make(s) }) as Props;
      it('rejects an unknown id', () => {
        expect(codes(withRow({ id: 'made-up-museum', name: 'Made Up' }))).toContainEqual([
          'unknown_museum_stop',
          `${group}.0.id`,
        ]);
      });
      it('rejects a generic place', () => {
        const place = FACTS.places.find((x) => x.id === 'kings-cross')!;
        expect(codes(withRow({ id: place.id, name: place.name }))).toContainEqual([
          'unknown_museum_stop',
          `${group}.0.id`,
        ]);
      });
      it('rejects a swapped or altered name', () => {
        expect(codes(withRow({ ...SCI, name: TATE.name }))).toContainEqual([
          'stop_name_mismatch',
          `${group}.0.name`,
        ]);
        expect(codes(withRow({ ...SCI, name: 'science museum' }))).toContainEqual([
          'stop_name_mismatch',
          `${group}.0.name`,
        ]);
      });
    });
  }

  it('reports the row index of the offending row', () => {
    const p = { ...propsFor(), removed: [NHM, { id: 'x', name: 'X' }] } as Props;
    expect(codes(p)).toEqual([['unknown_museum_stop', 'removed.1.id']]);
  });

  it('keeps subtotal and lock diagnostics', () => {
    const p = propsFor();
    p.subtotals = p.subtotals.filter((r) => r.line !== 'dayTotal');
    expect(codes(p)).toEqual([['missing_subtotal', 'subtotals']]);
    const q = {
      ...propsFor(),
      removed: [TATE],
      retimed: [{ ...TATE, ...retime }],
      locks: [{ ...TATE, kind: 'slot' }],
    } as Props;
    expect(codes(q)).toEqual([
      ['lock_violated', 'removed'],
      ['slot_lock_moved', 'retimed'],
    ]);
  });
});
