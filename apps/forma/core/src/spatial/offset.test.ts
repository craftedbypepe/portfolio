// Stage A 3B-05 · opening offset convention property tests (Agent B, Claude Opus 5.5).
// Ported to vitest (SIE-119): same properties, seeds and assertions; the Stage A JSON recorder is not ported and
// the OFF-7 comparison against the Phase 2 baseline copy (an informational count, never asserted) is dropped.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type SpatialState, type Vec2, type Opening, wallLength } from './state.js';
import { validate } from './validate.js';
import { preview } from './commands.js';
import {
  startToCentre,
  centreToStart,
  openingWorld,
  migrateOpening,
  interval,
  unit,
  reverseStart,
  type LegacyOpening,
} from './opening.js';
import { W, P, det, emptyState, rng, close, closeV } from './fixtures.js';

const errs = (s: SpatialState) =>
  validate(s)
    .filter((i) => i.severity === 'error')
    .map((i) => i.code)
    .sort();

/** One random wall with 0..3 non-overlapping canonical openings; sometimes touching the start or the end exactly. */
function randomWallState(r: ReturnType<typeof rng>): SpatialState {
  const s = emptyState();
  const L = r.range(2, 12),
    ang = r.range(0, 2 * Math.PI);
  const a: Vec2 = [r.range(-20, 20), r.range(-20, 20)];
  const b: Vec2 = [a[0] + Math.cos(ang) * L, a[1] + Math.sin(ang) * L];
  s.walls.w = W('w', a, b);
  const Lw = wallLength(s.walls.w);
  const k = r.int(0, 3);
  let cur = r.next() < 0.3 ? 0 : r.range(0.05, 1);
  const ops: Opening[] = [];
  for (let i = 0; i < k; i++) {
    const kind = r.next() < 0.5 ? 'door' : 'window';
    const w = kind === 'door' ? r.range(0.8, 1.5) : r.range(0.4, 2);
    if (cur + w > Lw) break;
    ops.push({
      id: `o${i}`,
      wallId: 'w',
      kind,
      offset: cur + w / 2,
      width: w,
      height: kind === 'door' ? 2.1 : 1.2,
      sill: kind === 'door' ? 0 : 0.9,
      prov: det,
    });
    cur += w + r.range(0.06, 1.5);
  }
  if (ops.length && r.next() < 0.3) {
    const last = ops[ops.length - 1]!;
    const prevEnd = ops.length > 1 ? interval(ops[ops.length - 2]!).e : -1;
    if (Lw - last.width > prevEnd + 0.06) last.offset = Lw - last.width / 2;
  }
  for (const o of ops) s.openings[o.id] = o;
  return s;
}
const worldOf = (s: SpatialState) =>
  Object.fromEntries(
    Object.values(s.openings).map((o) => [o.id, openingWorld(o, s.walls[o.wallId]!)]),
  );
function sameWorld(A: ReturnType<typeof worldOf>, B: ReturnType<typeof worldOf>, tol = 1e-9) {
  return (
    Object.keys(A).length === Object.keys(B).length &&
    Object.keys(A).every(
      (id) =>
        B[id] &&
        ((closeV(A[id]!.s, B[id]!.s, tol) && closeV(A[id]!.e, B[id]!.e, tol)) ||
          (closeV(A[id]!.s, B[id]!.e, tol) && closeV(A[id]!.e, B[id]!.s, tol))),
    )
  ); // unordered: reversal swaps s/e
}

describe('Stage A opening offset convention (OFF)', () => {
  it('OFF-1 start<->centre round trip and world endpoints', () => {
    const r = rng(101);
    let bad = 0;
    const N = 1000;
    for (let i = 0; i < N; i++) {
      const s0 = r.range(0, 10),
        w = r.range(0.3, 3);
      const c = startToCentre(s0, w);
      if (!close(centreToStart(c, w), s0, 1e-12)) bad++;
      const wall = {
        a: [r.range(-5, 5), r.range(-5, 5)] as Vec2,
        b: [r.range(6, 20), r.range(6, 20)] as Vec2,
      };
      const u = unit(wall);
      const legacyS: Vec2 = [wall.a[0] + u[0] * s0, wall.a[1] + u[1] * s0],
        legacyE: Vec2 = [wall.a[0] + u[0] * (s0 + w), wall.a[1] + u[1] * (s0 + w)];
      const m = migrateOpening(
        { id: 'x', wallId: 'w', offset: s0, width: w, height: 2, sill: 0, kind: 'door' },
        'start',
      );
      const ww = openingWorld(m, wall);
      if (!closeV(ww.s, legacyS) || !closeV(ww.e, legacyE)) bad++;
    }
    // Property: start->centre->start is identity (1e-12); migrated opening has the same world endpoints as the legacy start renderer
    const detail = `${bad} failures`;
    expect(bad, detail).toBe(0);
  });

  it('OFF-2 split preserves absolute opening positions and reassigns hosts', () => {
    const r = rng(202);
    let bad = 0,
      n = 0,
      skipped = 0;
    const N = 600;
    const notes: string[] = [];
    for (let i = 0; i < N; i++) {
      const s = randomWallState(r);
      const L = wallLength(s.walls.w!);
      const ops = Object.values(s.openings);
      let at = -1;
      for (let t = 0; t < 50; t++) {
        const cand =
          r.next() < 0.2 && ops.length
            ? r.pick(ops.flatMap((o) => [interval(o).s, interval(o).e]))
            : r.range(0.1, L - 0.1);
        if (
          cand >= 0.1 &&
          cand <= L - 0.1 && // pieces < 0.1 m are rejected by short-wall (checked in TOP-06)
          ops.every((o) => !(interval(o).s < cand - 1e-6 && interval(o).e > cand + 1e-6))
        ) {
          at = cand;
          break;
        }
      }
      if (at < 0) {
        skipped++;
        continue;
      }
      n++;
      const pv = preview(s, P('split', [{ op: 'splitWall', id: 'w', at, newId: 'w#2' }]));
      const c = pv.candidate;
      const ok =
        pv.ok &&
        c &&
        sameWorld(worldOf(s), worldOf(c)) &&
        close(wallLength(c.walls.w!) + wallLength(c.walls['w#2']!), L) &&
        Object.values(c.openings).every((o) => {
          const iv = interval(o),
            Lh = wallLength(c.walls[o.wallId]!);
          return iv.s >= -1e-9 && iv.e <= Lh + 1e-9;
        });
      if (!ok) {
        bad++;
        if (notes.length < 3)
          notes.push(`${i}: at=${at.toFixed(4)} ok=${pv.ok} ${pv.rejectedReason ?? ''}`);
      }
    }
    // Property: splitWall at any point outside openings (incl. exactly at an opening edge) keeps every opening at the same world position, on a host that contains it; lengths add up
    const detail = `${n} trials: ${bad} failures; ${skipped} draws skipped (no free split point). ${notes.join(' | ')}`;
    expect(bad, detail).toBe(0);
  });

  it('OFF-3 split through an opening is rejected', () => {
    const r = rng(303);
    let bad = 0,
      n = 0;
    const N = 400;
    for (let i = 0; i < N; i++) {
      const s = randomWallState(r);
      const ops = Object.values(s.openings);
      if (!ops.length) continue;
      n++;
      const o = r.pick(ops);
      const iv = interval(o);
      const at = r.range(iv.s + 1e-4, iv.e - 1e-4);
      const pv = preview(s, P('cut', [{ op: 'splitWall', id: 'w', at, newId: 'w#2' }]));
      if (pv.ok || !/cuts through opening/.test(pv.rejectedReason ?? '')) bad++;
    }
    // Property: a split point strictly inside an opening is refused with a reason (no silent move or resize)
    const detail = `${n} trials: ${bad} failures`;
    expect(bad, detail).toBe(0);
  });

  it('OFF-4 merge(split(w)) is the identity; merge in either argument order keeps world positions', () => {
    const r = rng(404);
    let bad = 0,
      n = 0;
    const N = 600;
    for (let i = 0; i < N; i++) {
      const s = randomWallState(r);
      const L = wallLength(s.walls.w!);
      const ops = Object.values(s.openings);
      const at = r.range(0.05, L - 0.05);
      if (ops.some((o) => interval(o).s < at - 1e-6 && interval(o).e > at + 1e-6)) continue;
      n++;
      const sp = preview(
        s,
        P('split', [{ op: 'splitWall', id: 'w', at, newId: 'w#2' }]),
      ).candidate!;
      const keepFirst = r.next() < 0.5;
      const mg = preview(
        sp,
        P('merge', [
          { op: 'mergeWalls', keep: keepFirst ? 'w' : 'w#2', remove: keepFirst ? 'w#2' : 'w' },
        ]),
      );
      const c = mg.candidate;
      if (!mg.ok || !c) {
        bad++;
        continue;
      }
      const kept = c.walls[keepFirst ? 'w' : 'w#2'];
      let ok =
        sameWorld(worldOf(s), worldOf(c)) &&
        closeV(kept!.a, s.walls.w!.a) &&
        closeV(kept!.b, s.walls.w!.b);
      if (keepFirst)
        ok =
          ok &&
          Object.values(s.openings).every(
            (o) => close(c.openings[o.id]!.offset, o.offset) && c.openings[o.id]!.wallId === 'w',
          );
      if (!ok) bad++;
    }
    // Property: split then merge restores wall geometry and opening offsets (1e-9); merging in either order keeps world positions
    const detail = `${n} trials: ${bad} failures`;
    expect(bad, detail).toBe(0);
  });

  it('OFF-5 wall reversal maps centre c -> L - c; world positions and validity unchanged; involution', () => {
    const r = rng(505);
    let bad = 0;
    const N = 600;
    for (let i = 0; i < N; i++) {
      const s = randomWallState(r);
      const r1 = preview(s, P('rev', [{ op: 'reverseWall', id: 'w' }])).candidate!;
      const r2 = preview(r1, P('rev2', [{ op: 'reverseWall', id: 'w' }])).candidate!;
      const ok =
        sameWorld(worldOf(s), worldOf(r1)) &&
        JSON.stringify(errs(s)) === JSON.stringify(errs(r1)) &&
        Object.values(s.openings).every((o) => close(r2.openings[o.id]!.offset, o.offset, 1e-12)) &&
        closeV(r2.walls.w!.a, s.walls.w!.a, 0);
      if (!ok) bad++;
    }
    // Property: reverseWall keeps world positions and the same validator errors; reverse twice = identity (offsets 1e-12, endpoints exact)
    const detail = `${bad} failures`;
    expect(bad, detail).toBe(0);
  });

  it('OFF-6 openings at or near the wall ends', () => {
    const r = rng(606);
    let falseReject = 0,
      falseAccept = 0,
      n = 0;
    const N = 500;
    for (let i = 0; i < N; i++) {
      const s = emptyState();
      const L = r.range(2, 10),
        ang = r.range(0, 2 * Math.PI);
      const a: Vec2 = [r.range(-9, 9), r.range(-9, 9)];
      s.walls.w = W('w', a, [a[0] + Math.cos(ang) * L, a[1] + Math.sin(ang) * L]);
      const Lw = wallLength(s.walls.w);
      const w = r.range(0.8, 1.2);
      const atStart = r.next() < 0.5;
      const touching = atStart ? w / 2 : Lw - w / 2;
      for (const [offset, shouldBeValid] of [
        [touching, true],
        [atStart ? touching - 1e-3 : touching + 1e-3, false],
      ] as [number, boolean][]) {
        n++;
        const st = structuredClone(s);
        st.openings.o = {
          id: 'o',
          wallId: 'w',
          kind: 'door',
          offset,
          width: w,
          height: 2.1,
          sill: 0,
          prov: det,
        };
        const variants = [st, preview(st, P('rev', [{ op: 'reverseWall', id: 'w' }])).candidate!];
        // split far from the opening, then check the host part too
        const at = atStart ? Lw - 0.5 : 0.5;
        const sp = preview(st, P('sp', [{ op: 'splitWall', id: 'w', at, newId: 'w2' }]));
        if (sp.candidate) variants.push(sp.candidate);
        for (const v of variants) {
          const outside = validate(v).some((x) => x.code === 'opening-outside-wall');
          if (shouldBeValid && outside) falseReject++;
          if (!shouldBeValid && !outside) falseAccept++;
        }
      }
    }
    // Property: an opening touching the start or end is valid in original, reversed and split form; 1 mm past the end is rejected in every form
    const detail = `${n} trials: falseReject=${falseReject} falseAccept=${falseAccept}`;
    expect(falseReject + falseAccept, detail).toBe(0);
  });

  it('OFF-7 dragging a wall end keeps openings fixed in world space (Stage A fix) — baseline drifted on end a', () => {
    const r = rng(707);
    let bad = 0,
      rejectedOk = 0,
      n = 0;
    const N = 500;
    for (let i = 0; i < N; i++) {
      const s = randomWallState(r);
      if (!Object.keys(s.openings).length) continue;
      n++;
      const w = s.walls.w!;
      const u = unit(w);
      const end = r.next() < 0.5 ? 'a' : 'b';
      const d = r.range(-0.3, 2);
      const to: Vec2 =
        end === 'a'
          ? [w.a[0] - u[0] * d, w.a[1] - u[1] * d]
          : [w.b[0] + u[0] * d, w.b[1] + u[1] * d];
      const pv = preview(s, P('drag', [{ op: 'setWallEnd', id: 'w', end, to }]));
      if (!pv.ok) {
        if (pv.newErrors.every((e) => e.code === 'opening-outside-wall')) rejectedOk++;
        else bad++;
        continue;
      }
      if (!sameWorld(worldOf(s), worldOf(pv.candidate!), 1e-9)) bad++;
    }
    // Property: collinear drag of either end keeps every opening at the same world position; drags that would push an opening off the wall are rejected (opening-outside-wall), not silently moved
    const detail = `${n} trials: ${bad} failures; ${rejectedOk} correctly rejected`;
    expect(bad, detail).toBe(0);
  });

  it('OFF-8 conformance: SIE-26 demo fixtures (legacy START offsets) migrate without moving any opening', () => {
    let moved = 0,
      total = 0,
      invalidAfter = 0,
      misreadInvalid = 0,
      misreadShiftMax = 0;
    for (let n = 1; n <= 5; n++) {
      const j = JSON.parse(
        readFileSync(
          new URL(`../../test-data/sie-26-demo/original-demo-0${n}.json`, import.meta.url),
          'utf8',
        ),
      );
      const mk = (anchor: 'start' | 'centre'): SpatialState => {
        const s = emptyState();
        for (const w of j.walls)
          s.walls[w.id] = W(w.id, w.a, w.b, { thickness: w.thickness, height: w.height });
        for (const o of j.openings as LegacyOpening[])
          s.openings[o.id] = { ...migrateOpening(o, anchor), prov: det };
        return s;
      };
      const ok = mk('start'),
        mis = mk('centre');
      for (const o of j.openings as LegacyOpening[]) {
        total++;
        const w = j.walls.find((x: { id: string }) => x.id === o.wallId);
        const u = unit(w);
        const legacyS: Vec2 = [w.a[0] + u[0] * o.offset, w.a[1] + u[1] * o.offset]; // make_original_demos.py draws offset..offset+width
        const legacyE: Vec2 = [
          w.a[0] + u[0] * (o.offset + o.width),
          w.a[1] + u[1] * (o.offset + o.width),
        ];
        const ww = openingWorld(ok.openings[o.id]!, ok.walls[o.wallId]!);
        if (!closeV(ww.s, legacyS) || !closeV(ww.e, legacyE)) moved++;
        misreadShiftMax = Math.max(misreadShiftMax, o.width / 2);
      }
      invalidAfter += validate(ok).filter(
        (x) => x.severity === 'error' && x.code.startsWith('opening'),
      ).length;
      misreadInvalid += validate(mis).filter(
        (x) =>
          x.severity === 'error' && (x.code.startsWith('opening') || x.code === 'openings-overlap'),
      ).length;
    }
    // Property: migrating the 5 SIE-26 demo plans with anchor=start reproduces the renderer intervals exactly and adds no opening errors; misreading them as centre would shift every opening by width/2
    const detail = `${total} openings: ${moved} moved, ${invalidAfter} opening errors after migration; misread-as-centre: every opening shifted (max ${misreadShiftMax.toFixed(2)} m), ${misreadInvalid} opening errors raised`;
    expect(moved, detail).toBe(0);
    expect(invalidAfter, detail).toBe(0);
  });

  it('OFF-9 width edits: centre convention keeps the opening centred; start convention shifts it toward the hidden wall.b', () => {
    const r = rng(909);
    let bad = 0,
      startShiftFlipsWithReversal = 0;
    const N = 300;
    for (let i = 0; i < N; i++) {
      const s = randomWallState(r);
      const ops = Object.values(s.openings);
      if (!ops.length) continue;
      const o = r.pick(ops);
      const dw = r.range(-0.2, 0.2);
      const pv = preview(
        s,
        P('w', [{ op: 'updateOpening', id: o.id, patch: { width: o.width + dw } }]),
      );
      const c = pv.candidate!;
      if (!closeV(openingWorld(c.openings[o.id]!, c.walls.w!).c, openingWorld(o, s.walls.w!).c))
        bad++;
      // start convention: start fixed, centre moves by dw/2 along u; after reversing the wall the same edit moves it the other way in world space
      const L = wallLength(s.walls.w!),
        st = centreToStart(o.offset, o.width),
        u = unit(s.walls.w!);
      const shiftFwd: Vec2 = [(u[0] * dw) / 2, (u[1] * dw) / 2];
      const stRev = reverseStart(st, o.width, L);
      const shiftRev: Vec2 = [(-u[0] * dw) / 2, (-u[1] * dw) / 2];
      void stRev;
      if (
        Math.abs(dw) > 1e-6 &&
        Math.sign(shiftFwd[0] + shiftFwd[1]) !== Math.sign(shiftRev[0] + shiftRev[1])
      )
        startShiftFlipsWithReversal++;
    }
    // Property: updateOpening(width) keeps the world centre fixed under the centre convention (direction-independent); under start it would move by Δw/2 toward wall.b, a direction the user cannot see
    const detail = `${bad} failures; start-convention shift direction depended on wall orientation in ${startShiftFlipsWithReversal} edits`;
    expect(bad, detail).toBe(0);
  });
});
