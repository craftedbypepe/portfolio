// Stage A 3B-05 · topology validation tests (Agent B, Claude Opus 5.5).
// Ported to vitest (SIE-119): same fixtures, seeds and assertions. Stage A also ran each input through the Phase 2
// baseline validator to annotate its report; those notes were never asserted and the baseline copy is not ported.
import { describe, expect, it } from 'vitest';
import { type SpatialState, deriveRooms, wallLength } from './state.js';
import { validate } from './validate.js';
import { preview } from './commands.js';
import { healJunctions, roomSignature } from './topology.js';
import { W, P, det, baseline, emptyState, rng } from './fixtures.js';

const codes = (s: SpatialState, v = validate) =>
  v(s)
    .map((i) => `${i.severity[0]}:${i.code}`)
    .sort();
const has = (s: SpatialState, code: string, v = validate) => v(s).some((i) => i.code === code);
const areas = (s: SpatialState) =>
  deriveRooms(s, 'L0')
    .map((r) => `${r.name ?? '?'}=${r.area.toFixed(2)}`)
    .sort()
    .join(' ');
/** `property` documents what the row checks (it was the Stage A report text); `detail` is the failure message. */
function row(id: string, property: string, pass: boolean, detail: string) {
  expect(pass, `${id}: ${property} — ${detail}`).toBe(true);
}

describe('Stage A topology validation (TOP)', () => {
  it('TOP-01 T-junctions: a third T stem splits a room; rooms and labels derive correctly', () => {
    const s = baseline();
    s.walls.w6 = W('w6', [4, 2], [8, 2]); // stem from interior wall w5 to exterior w2
    s.labels.bed2 = { id: 'bed2', name: 'Bedroom 2', at: [6, 1], level: 'L0', prov: det };
    const a = areas(s),
      errs = codes(s).filter((c) => c.startsWith('e:'));
    row(
      'TOP-01',
      'T-junction stems (both ends on wall interiors) close rooms; 3 rooms 24/16/8 m², no errors or junction warnings',
      a === 'Bedroom 2=8.00 Bedroom=16.00 Living=24.00' &&
        errs.length === 0 &&
        !has(s, 'unsnapped-junction'),
      `${a}; ${codes(s).join(',') || 'no issues'}`,
    );
  });

  it('TOP-02 near-miss T-junction (1 cm gap): flagged, then healed', () => {
    const s = baseline();
    s.walls.w6 = W('w6', [4, 2], [7.99, 2]);
    s.labels.bed2 = { id: 'bed2', name: 'Bedroom 2', at: [6, 1], level: 'L0', prov: det };
    const before = areas(s);
    const flagged = has(s, 'unsnapped-junction');
    const h = healJunctions(s);
    const after = areas(h.state);
    row(
      'TOP-02',
      'an end 1 cm short of a wall is warned (unsnapped-junction) because the derived room stays open; healJunctions snaps it and the room closes',
      flagged &&
        !has(h.state, 'unsnapped-junction') &&
        after === 'Bedroom 2=8.00 Bedroom=16.00 Living=24.00' &&
        h.moved.length === 1,
      `before heal: ${before} (bedroom side not split); flagged=${flagged}; moved=${JSON.stringify(h.moved.map((m) => [m.wallId, m.end, m.kind]))}; after: ${after}`,
    );
  });

  it('TOP-03 crossing walls (X) are legal junctions: 4 faces', () => {
    const s = emptyState();
    Object.assign(s.walls, {
      a: W('a', [0, 0], [6, 0]),
      b: W('b', [6, 0], [6, 6]),
      c: W('c', [6, 6], [0, 6]),
      d: W('d', [0, 6], [0, 0]),
      x: W('x', [3, 0], [3, 6]),
      y: W('y', [0, 3], [6, 3]),
    });
    const rooms = deriveRooms(s, 'L0');
    row(
      'TOP-03',
      'two walls crossing mid-span produce 4 rooms of 9 m² and no overlap error',
      rooms.length === 4 &&
        rooms.every((r) => Math.abs(r.area - 9) < 1e-9) &&
        !has(s, 'overlapping-walls'),
      `${rooms.length} rooms: ${rooms.map((r) => r.area.toFixed(2)).join(',')}`,
    );
  });

  it('TOP-04 collinear merge: allowed end-to-end, refused otherwise', () => {
    const base = baseline();
    const split = preview(
      base,
      P('s', [{ op: 'splitWall', id: 'w3', at: 4, newId: 'w3b' }]),
    ).candidate!; // split at the T-junction with w5
    const okMerge = preview(split, P('m', [{ op: 'mergeWalls', keep: 'w3', remove: 'w3b' }]));
    const cases: [string, SpatialState, { keep: string; remove: string }, RegExp][] = [];
    const bent = structuredClone(base);
    bent.walls.w6 = W('w6', [8, 6], [9, 7]);
    cases.push(['non-collinear', bent, { keep: 'w2', remove: 'w6' }, /not collinear/]);
    const thick = structuredClone(split);
    thick.walls.w3b!.thickness = 0.3;
    cases.push(['different thickness', thick, { keep: 'w3', remove: 'w3b' }, /differ/]);
    const gap = structuredClone(base);
    gap.walls.w6 = W('w6', [8.5, 0], [10, 0]);
    cases.push([
      'gap between ends',
      gap,
      { keep: 'w1', remove: 'w6' },
      /share exactly one end|locked/,
    ]);
    const back = structuredClone(split);
    back.walls.w7 = W('w7', [8, 6], [6, 6]);
    cases.push([
      'folds back over itself',
      back,
      { keep: 'w3', remove: 'w7' },
      /not collinear|share/,
    ]);
    const locked = structuredClone(base);
    locked.walls.w6 = W('w6', [8, 0], [9, 0]);
    cases.push(['locked dimension', locked, { keep: 'w1', remove: 'w6' }, /locked/]);
    const refused = cases.map(([name, s, c, re]) => {
      const pv = preview(s, P('m', [{ op: 'mergeWalls', ...c }]));
      return { name, ok: !pv.ok && re.test(pv.rejectedReason ?? ''), why: pv.rejectedReason };
    });
    const sigSame = roomSignature(okMerge.candidate!) === roomSignature(base);
    row(
      'TOP-04',
      'merge of two collinear end-to-end walls with equal section is accepted and rooms are unchanged; non-collinear, different section, gap, fold-back and locked-dimension merges are refused with a reason',
      okMerge.ok && sigSame && refused.every((r) => r.ok),
      `merge ok=${okMerge.ok}, rooms unchanged=${sigSame}; refused: ${refused.map((r) => `${r.name}=${r.ok}`).join(', ')}`,
    );
  });

  it('TOP-05 collinear overlaps vs touching', () => {
    const touching = baseline();
    touching.walls.w6 = W('w6', [8, 0], [10, 0]); // end-to-end extension
    const partial = baseline();
    partial.walls.w6 = W('w6', [6, 0], [10, 0]); // overlaps w1 by 2 m
    const contained = baseline();
    contained.walls.w6 = W('w6', [2, 0], [3, 0]); // fully inside w1
    row(
      'TOP-05',
      'end-to-end collinear walls are not an overlap; partial and contained collinear overlaps are errors',
      !has(touching, 'overlapping-walls') &&
        has(partial, 'overlapping-walls') &&
        has(contained, 'overlapping-walls'),
      `touching=${has(touching, 'overlapping-walls')} partial=${has(partial, 'overlapping-walls')} contained=${has(contained, 'overlapping-walls')}`,
    );
  });

  it('TOP-06 zero-length and tiny walls', () => {
    const z = baseline();
    z.walls.w0 = W('w0', [2, 3], [2, 3]);
    z.openings.oz = {
      id: 'oz',
      wallId: 'w0',
      kind: 'window',
      offset: 0,
      width: 0.5,
      height: 1,
      sill: 1,
      prov: det,
    };
    let threw = false,
      iss: string[] = [];
    try {
      iss = codes(z);
    } catch {
      threw = true;
    }
    const nan = validate(z).some((i) => /NaN/.test(i.message));
    const collapse = preview(
      baseline(),
      P('c', [{ op: 'setWallEnd', id: 'w2', end: 'b', to: [8, 0.05] }]),
    );
    const splitTiny = preview(
      baseline(),
      P('t', [{ op: 'splitWall', id: 'w4', at: 0.05, newId: 'w4b' }]),
    );
    row(
      'TOP-06',
      'a zero-length wall gives short-wall (+ opening-outside-wall for its opening) without throwing or NaN; edits that collapse a wall or split off a piece < 0.1 m are rejected',
      !threw &&
        !nan &&
        iss.includes('e:short-wall') &&
        iss.includes('e:opening-outside-wall') &&
        areas(z) === areas(baseline()) &&
        !collapse.ok &&
        !splitTiny.ok,
      `threw=${threw} nan=${nan} issues=${[...new Set(iss)].join(',')}; collapse rejected=${!collapse.ok}; tiny split rejected=${!splitTiny.ok} (${splitTiny.rejectedReason})`,
    );
  });

  it('TOP-07 duplicate and near-duplicate vertices', () => {
    const dup = baseline();
    dup.walls.w6 = W('w6', [4, 0], [4, 6]);
    const rev = baseline();
    rev.walls.w6 = W('w6', [4, 6], [4, 0]);
    const nearV = baseline();
    nearV.walls.w2!.a = [8.0003, 0]; // 0.3 mm off the corner w1.b
    const tinyV = baseline();
    tinyV.walls.w2!.a = [8.00004, 0]; // 0.04 mm (below the 0.1 mm node key)
    const nearSig = areas(nearV);
    const healed = healJunctions(nearV).state;
    row(
      'TOP-07',
      'exact and reversed duplicate walls are overlap errors; a corner 0.3 mm off is flagged (unsnapped-junction) and healed back to two 24 m² rooms; a 0.04 mm offset still derives correctly',
      has(dup, 'overlapping-walls') &&
        has(rev, 'overlapping-walls') &&
        has(nearV, 'unsnapped-junction') &&
        areas(healed) === 'Bedroom=24.00 Living=24.00' &&
        areas(tinyV) === 'Bedroom=24.00 Living=24.00',
      `dup=${has(dup, 'overlapping-walls')} reversed=${has(rev, 'overlapping-walls')}; 0.3 mm corner rooms before heal: "${nearSig}", flagged=${has(nearV, 'unsnapped-junction')}, after heal: ${areas(healed)}; 0.04 mm: ${areas(tinyV)}`,
    );
  });

  it('TOP-08 openings wider than the wall', () => {
    const s = emptyState();
    s.walls.w = W('w', [0, 0], [0.8, 0]);
    s.openings.d = {
      id: 'd',
      wallId: 'w',
      kind: 'door',
      offset: 0.4,
      width: 0.9,
      height: 2.1,
      sill: 0,
      prov: det,
    };
    const shrink = preview(
      baseline(),
      P('sh', [{ op: 'setWallEnd', id: 'w2', end: 'b', to: [8, 3.2] }]),
    ); // window win spans 2.3..3.7 on w2
    const widen = preview(
      baseline(),
      P('wd', [{ op: 'updateOpening', id: 'win', patch: { width: 7 } }]),
    );
    row(
      'TOP-08',
      'a 0.9 m door on a 0.8 m wall is an error; shrinking a wall under an existing window or widening the window past the wall is rejected',
      has(s, 'opening-outside-wall') &&
        !shrink.ok &&
        /extends past/.test(shrink.rejectedReason ?? '') &&
        !widen.ok,
      `static=${has(s, 'opening-outside-wall')}; shrink: ${shrink.rejectedReason}; widen: ${widen.rejectedReason}`,
    );
  });

  it('TOP-09 overlapping openings', () => {
    const add = (gap: number, kind: 'door' | 'window' = 'door') => {
      const s = baseline();
      const e = 3 + 0.45;
      s.openings.x = {
        id: 'x',
        wallId: 'w5',
        kind,
        offset: e + gap + 0.45,
        width: 0.9,
        height: kind === 'door' ? 2.1 : 0.6,
        sill: kind === 'door' ? 0 : 2.1,
        prov: det,
      };
      return s;
    };
    const dupId = baseline();
    dupId.openings.d1copy = { ...dupId.openings.d1!, id: 'd1copy' };
    const r = {
      gap004: has(add(0.04), 'openings-overlap'),
      gap006: has(add(0.06), 'openings-overlap'),
      highWindowOverDoor: has(add(-0.9, 'window'), 'openings-overlap'),
      duplicate: has(dupId, 'openings-overlap'),
    };
    row(
      'TOP-09',
      'openings closer than 5 cm or overlapping on one wall are errors (also a high window over a door: plan-level rule, vertical position ignored in v1); 6 cm apart is fine; an exact duplicate is an error',
      r.gap004 && !r.gap006 && r.highWindowOverDoor && r.duplicate,
      JSON.stringify(r),
    );
  });

  it('TOP-10 unclosed rooms', () => {
    const gap = baseline();
    gap.walls.w2!.b = [8, 5.5]; // 0.5 m gap at the top-right corner
    const iss = codes(gap);
    row(
      'TOP-10',
      'a 0.5 m gap in the outline gives dangling-end warnings and "room not closed" for the label inside; the open side derives no room',
      iss.includes('w:dangling-end') &&
        iss.includes('w:room-not-closed') &&
        areas(gap) === 'Living=24.00',
      `${[...new Set(iss)].join(',')}; rooms: ${areas(gap)}`,
    );
  });

  it('TOP-11 room derivation is stable under topology-preserving edits (property)', () => {
    const r = rng(1111);
    const N = 300;
    let bad = 0;
    const sig0 = roomSignature(baseline());
    const notes: string[] = [];
    for (let i = 0; i < N; i++) {
      let s = baseline();
      const steps: string[] = [];
      for (let k = 0; k < 6; k++) {
        const ids = Object.keys(s.walls).filter(
          (id) => !Object.values(s.constraints.locked).some((c) => c.wallId === id),
        );
        const id = r.pick(ids);
        const L = wallLength(s.walls[id]!);
        const choice = r.int(0, 2);
        let cmd;
        if (choice === 0) cmd = { op: 'reverseWall' as const, id };
        else if (choice === 1)
          cmd = { op: 'splitWall' as const, id, at: r.range(0.2, L - 0.2), newId: `${id}.${k}` };
        else {
          const pairs = Object.values(s.walls).flatMap((a) =>
            Object.values(s.walls)
              .filter((b) => b.id !== a.id)
              .map((b) => [a.id, b.id] as const),
          );
          const [keep, remove] = r.pick(pairs);
          cmd = { op: 'mergeWalls' as const, keep, remove };
        }
        const pv = preview(s, P(`e${k}`, [cmd]));
        if (pv.ok) {
          s = pv.candidate!;
          steps.push(cmd.op);
        }
      }
      // shuffle insertion order of walls too
      const shuffled = Object.fromEntries(Object.entries(s.walls).sort(() => r.next() - 0.5));
      s = { ...s, walls: shuffled };
      if (roomSignature(s) !== sig0) {
        bad++;
        if (notes.length < 2) notes.push(steps.join('>'));
      }
    }
    row(
      'TOP-11',
      `random sequences of 6 split/merge/reverse edits (+ shuffled wall order) leave rooms identical: same polygons (collinear vertices removed), areas and labels — ${N} sequences`,
      bad === 0,
      `${bad}/${N} changed ${notes.join(' | ')}`,
    );
  });

  it('TOP-12 rooms track their labels through geometry edits', () => {
    const s0 = baseline();
    const moves = [0.5, -1, 1.5, -0.25];
    let s = s0;
    const seen: string[] = [];
    for (const d of moves) {
      const pv = preview(s, P('mv', [{ op: 'moveWall', id: 'w5', delta: [d, 0] }]));
      s = pv.candidate!;
      seen.push(areas(s));
    }
    const total = deriveRooms(s, 'L0').reduce((t, r) => t + r.area, 0);
    const twice = JSON.stringify(deriveRooms(s, 'L0')) === JSON.stringify(deriveRooms(s, 'L0'));
    row(
      'TOP-12',
      'moving the interior wall keeps each label in its own room, total area constant (48 m²), and repeated derivation is identical',
      seen.every((x) => /Bedroom=\d/.test(x) && /Living=\d/.test(x)) &&
        Math.abs(total - 48) < 1e-9 &&
        twice,
      seen.join(' → '),
    );
  });
});
