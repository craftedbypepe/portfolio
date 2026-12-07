// 14 edit cases for canonical state + validator + proposals + undo/redo + alternatives.
// Ported to vitest (SIE-119) from the Stage A run. Stage A's last test wrote the results to out/; here it compares
// them with the results Stage A recorded (test-data/stage-a/case-results.json), so any drift in behaviour fails.
import { describe, expect, it } from 'vitest';
import recorded from '../../test-data/stage-a/case-results.json' with { type: 'json' };
import { type SpatialState, deriveRooms, stableStringify } from './state.js';
import { validate } from './validate.js';
import { preview, SpatialDoc, compareAlternatives, type Proposal } from './commands.js';

const det = { source: 'detected' as const, confidence: 0.9 };
const W = (id: string, a: [number, number], b: [number, number]) => ({
  id,
  a,
  b,
  thickness: 0.15,
  height: 2.7,
  level: 'L0',
  prov: det,
});
function baseline(): SpatialState {
  return {
    schema: 'forma.spatial/0.1',
    revision: 0,
    units: 'm',
    scale: { confirmed: true, method: 'dimension', pxPerM: 50 },
    levels: [{ id: 'L0', elevation: 0 }],
    walls: {
      w1: W('w1', [0, 0], [8, 0]),
      w2: W('w2', [8, 0], [8, 6]),
      w3: W('w3', [8, 6], [0, 6]),
      w4: W('w4', [0, 6], [0, 0]),
      w5: W('w5', [4, 0], [4, 6]),
    },
    openings: {
      entry: {
        id: 'entry',
        wallId: 'w1',
        kind: 'door',
        offset: 1.5,
        width: 0.9,
        height: 2.1,
        sill: 0,
        prov: det,
      },
      d1: {
        id: 'd1',
        wallId: 'w5',
        kind: 'door',
        offset: 3,
        width: 0.9,
        height: 2.1,
        sill: 0,
        prov: det,
      },
      win: {
        id: 'win',
        wallId: 'w2',
        kind: 'window',
        offset: 3,
        width: 1.4,
        height: 1.2,
        sill: 0.9,
        prov: det,
      },
    },
    labels: {
      living: { id: 'living', name: 'Living', at: [2, 3], level: 'L0', prov: det },
      bed: { id: 'bed', name: 'Bedroom', at: [6, 3], level: 'L0', prov: det },
    },
    constraints: { locked: { dimTop: { id: 'dimTop', wallId: 'w1', length: 8, tolerance: 0.01 } } },
  };
}
const P = (id: string, commands: Proposal['commands'], title = id): Proposal => ({
  id,
  title,
  commands,
  author: 'ai',
});
const results: { case: string; expect: string; got: string; detail?: string; pass: boolean }[] = [];
function record(name: string, expected: string, got: string, detail = '') {
  results.push({ case: name, expect: expected, got, detail, pass: expected === got });
  expect(got, `${name}: ${detail}`).toBe(expected);
}
const areas = (s: SpatialState) =>
  deriveRooms(s, 'L0')
    .map((r) => `${r.name ?? '?'}=${r.area.toFixed(2)}`)
    .sort()
    .join(' ');

describe('Stage A edit cases (01-14)', () => {
  it('01 baseline is valid; rooms derived from walls', () => {
    const s = baseline();
    const errs = validate(s).filter((i) => i.severity === 'error');
    record('01 baseline', 'valid', errs.length ? 'invalid' : 'valid', areas(s));
    expect(areas(s)).toBe('Bedroom=24.00 Living=24.00');
  });
  it('02 move interior wall +0.5 m -> areas recomputed', () => {
    const pv = preview(baseline(), P('p02', [{ op: 'moveWall', id: 'w5', delta: [0.5, 0] }]));
    record('02 moveWall', 'accepted', pv.ok ? 'accepted' : 'rejected', areas(pv.candidate!));
    expect(areas(pv.candidate!)).toBe('Bedroom=21.00 Living=27.00');
  });
  it('03 add 0.9 m door', () => {
    const pv = preview(
      baseline(),
      P('p03', [
        {
          op: 'addOpening',
          opening: {
            id: 'd2',
            wallId: 'w3',
            kind: 'door',
            offset: 6,
            width: 0.9,
            height: 2.1,
            sill: 0,
          },
        },
      ]),
    );
    record('03 addDoor', 'accepted', pv.ok ? 'accepted' : 'rejected');
  });
  it('04 door 0.4 m rejected', () => {
    const pv = preview(
      baseline(),
      P('p04', [
        {
          op: 'addOpening',
          opening: {
            id: 'd2',
            wallId: 'w3',
            kind: 'door',
            offset: 6,
            width: 0.4,
            height: 2.1,
            sill: 0,
          },
        },
      ]),
    );
    record('04 narrowDoor', 'rejected', pv.ok ? 'accepted' : 'rejected', pv.rejectedReason);
  });
  it('05 opening past wall end rejected', () => {
    const pv = preview(
      baseline(),
      P('p05', [
        {
          op: 'addOpening',
          opening: {
            id: 'w9',
            wallId: 'w2',
            kind: 'window',
            offset: 5.8,
            width: 1.2,
            height: 1.2,
            sill: 0.9,
          },
        },
      ]),
    );
    record('05 pastEnd', 'rejected', pv.ok ? 'accepted' : 'rejected', pv.rejectedReason);
  });
  it('06 overlapping openings rejected', () => {
    const pv = preview(
      baseline(),
      P('p06', [
        {
          op: 'addOpening',
          opening: {
            id: 'd3',
            wallId: 'w5',
            kind: 'door',
            offset: 3.5,
            width: 0.9,
            height: 2.1,
            sill: 0,
          },
        },
      ]),
    );
    record('06 overlap', 'rejected', pv.ok ? 'accepted' : 'rejected', pv.rejectedReason);
  });
  it('07 hallucinated id rejected, base untouched', () => {
    const b = baseline();
    const h = stableStringify(b);
    const pv = preview(b, P('p07', [{ op: 'moveWall', id: 'w99', delta: [1, 0] }]));
    record('07 unknownId', 'rejected', pv.ok ? 'accepted' : 'rejected', pv.rejectedReason);
    expect(stableStringify(b)).toBe(h);
  });
  it('08 breaking a typed (locked) dimension rejected', () => {
    const pv = preview(
      baseline(),
      P('p08', [{ op: 'setWallEnd', id: 'w1', end: 'b', to: [8.5, 0] }]),
    );
    record('08 locked', 'rejected', pv.ok ? 'accepted' : 'rejected', pv.rejectedReason);
  });
  it('09 delete interior wall -> rooms merge, cascade door, label-conflict warning', () => {
    const pv = preview(baseline(), P('p09', [{ op: 'deleteWall', id: 'w5' }]));
    record(
      '09 deleteWall',
      'accepted',
      pv.ok ? 'accepted' : 'rejected',
      pv.newWarnings.map((w) => w.code).join(','),
    );
    expect(pv.candidate!.openings.d1).toBeUndefined();
    expect(pv.newWarnings.some((w) => w.code === 'label-conflict')).toBe(true);
    expect(deriveRooms(pv.candidate!, 'L0').length).toBe(1);
  });
  it('10 split bedroom with new wall -> unlabelled room warning', () => {
    const pv = preview(
      baseline(),
      P('p10', [{ op: 'addWall', wall: W('w6', [4, 3.5], [8, 3.5]) }]),
    );
    record(
      '10 splitRoom',
      'accepted',
      pv.ok ? 'accepted' : 'rejected',
      pv.newWarnings.map((w) => w.code).join(','),
    );
    expect(pv.newWarnings.some((w) => w.code === 'unlabelled-room')).toBe(true);
  });
  it('11 undo/redo restores exact states; new edit clears redo', () => {
    const doc = new SpatialDoc(baseline());
    const h0 = stableStringify(doc.state);
    for (const p of [
      P('a', [{ op: 'moveWall', id: 'w5', delta: [0.5, 0] }]),
      P('b', [
        {
          op: 'addOpening',
          opening: {
            id: 'd2',
            wallId: 'w3',
            kind: 'door',
            offset: 6,
            width: 0.9,
            height: 2.1,
            sill: 0,
          },
        },
      ]),
      P('c', [{ op: 'renameRoom', labelId: 'bed', name: 'Study' }]),
    ])
      doc.accept(preview(doc.state, p));
    const h3 = stableStringify(doc.state);
    doc.undo();
    doc.undo();
    doc.undo();
    const back = stableStringify(doc.state) === h0;
    doc.redo();
    doc.redo();
    doc.redo();
    const fwd = stableStringify(doc.state) === h3;
    doc.undo();
    doc.accept(
      preview(doc.state, P('d', [{ op: 'renameRoom', labelId: 'living', name: 'Lounge' }])),
    );
    record('11 undoRedo', 'exact', back && fwd && !doc.canRedo ? 'exact' : 'mismatch');
  });
  it('12 alternatives compared without touching baseline', () => {
    const b = baseline();
    const h = stableStringify(b);
    const cmp = compareAlternatives(b, [
      P('A', [{ op: 'moveWall', id: 'w5', delta: [1, 0] }], 'Bigger living'),
      P('B', [{ op: 'moveWall', id: 'w5', delta: [-1, 0] }], 'Bigger bedroom'),
      P('C', [{ op: 'updateOpening', id: 'entry', patch: { width: 3 } }], 'Huge door'),
    ]);
    record(
      '12 alternatives',
      'A,B ok; C rejected; base unchanged',
      `${cmp
        .filter((c) => c.ok)
        .map((c) => c.id)
        .join(',')} ok; ${cmp
        .filter((c) => !c.ok)
        .map((c) => c.id)
        .join(',')} rejected; base ${stableStringify(b) === h ? 'unchanged' : 'CHANGED'}`.replace(
        'A,B ok',
        'A,B ok',
      ),
    );
  });
  it('13 stale preview cannot be accepted', () => {
    const doc = new SpatialDoc(baseline());
    const old = preview(doc.state, P('x', [{ op: 'moveWall', id: 'w5', delta: [0.5, 0] }]));
    doc.accept(preview(doc.state, P('y', [{ op: 'renameRoom', labelId: 'bed', name: 'Office' }])));
    let got = 'accepted';
    try {
      doc.accept(old);
    } catch {
      got = 'rejected';
    }
    record('13 stalePreview', 'rejected', got);
  });
  it('14 open room detected when exterior wall removed', () => {
    const pv = preview(baseline(), P('p14', [{ op: 'deleteWall', id: 'w2' }]));
    record(
      '14 openRoom',
      'accepted-with-warnings',
      pv.ok && pv.newWarnings.some((w) => w.code === 'room-not-closed')
        ? 'accepted-with-warnings'
        : 'other',
      pv.newWarnings.map((w) => w.code).join(','),
    );
  });
  it('zz results match the Stage A recording', () => {
    expect(results).toEqual(recorded);
  });
});
