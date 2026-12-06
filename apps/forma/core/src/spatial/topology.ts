// Stage A 3B-05 · topology helpers (Agent B, Claude Opus 5.5): endpoint moves that keep openings fixed in
// world space, junction healing, and a normalised room signature for stability tests.
import {
  type SpatialState,
  type Vec2,
  type Wall,
  deriveRooms,
  wallLength,
  sub,
  len,
  clone,
} from './state.js';
import { must, nth } from './util.js';

/** Move one wall end. Openings keep their distance from the FIXED end, so a collinear stretch or shrink
 *  leaves every opening at the same world position (centre convention: dragging `b` needs no change;
 *  dragging `a` adds the length change). */
export function moveEnd(s: SpatialState, w: Wall, end: 'a' | 'b', to: Vec2): void {
  const L0 = wallLength(w);
  w[end] = [to[0], to[1]];
  if (end === 'a') {
    const dL = wallLength(w) - L0;
    for (const o of Object.values(s.openings)) if (o.wallId === w.id) o.offset += dL;
  }
}

export function distPointSeg(p: Vec2, a: Vec2, b: Vec2): { d: number; t: number; q: Vec2 } {
  const ab = sub(b, a),
    L2 = ab[0] ** 2 + ab[1] ** 2;
  if (L2 < 1e-18) return { d: len(sub(p, a)), t: 0, q: [a[0], a[1]] };
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / L2));
  const q: Vec2 = [a[0] + ab[0] * t, a[1] + ab[1] * t];
  return { d: len(sub(p, q)), t, q };
}

/** Snap wall endpoints that are within `tol` of another wall (endpoint preferred, else nearest point on the
 *  segment) but not exactly on it. Deterministic (sorted ids). Intended for the detection/import path before the
 *  plan becomes canonical, and for the sketcher's snapping. Returns the healed copy and the list of moves. */
export function healJunctions(
  input: SpatialState,
  tol = 0.02,
): {
  state: SpatialState;
  moved: { wallId: string; end: 'a' | 'b'; from: Vec2; to: Vec2; kind: 'vertex' | 'segment' }[];
} {
  const s = clone(input);
  const moved: {
    wallId: string;
    end: 'a' | 'b';
    from: Vec2;
    to: Vec2;
    kind: 'vertex' | 'segment';
  }[] = [];
  const ids = Object.keys(s.walls).sort();
  for (const id of ids)
    for (const end of ['a', 'b'] as const) {
      const w = must(s.walls[id], `wall ${id}`);
      const p = w[end];
      let best: { d: number; q: Vec2; kind: 'vertex' | 'segment' } | null = null;
      for (const oid of ids) {
        if (oid === id) continue;
        const o = must(s.walls[oid], `wall ${oid}`);
        if (o.level !== w.level) continue;
        for (const v of [o.a, o.b]) {
          const d = len(sub(p, v));
          if (d <= tol && (!best || best.kind === 'segment' || d < best.d))
            best = { d, q: [v[0], v[1]], kind: 'vertex' };
        }
        if (best?.kind === 'vertex') continue;
        const r = distPointSeg(p, o.a, o.b);
        if (r.d <= tol && (!best || r.d < best.d)) best = { d: r.d, q: r.q, kind: 'segment' };
      }
      if (best && best.d > 1e-9) {
        const from: Vec2 = [p[0], p[1]];
        moveEnd(s, w, end, best.q);
        moved.push({ wallId: id, end, from, to: best.q, kind: best.kind });
      }
    }
  return { state: s, moved };
}

/** Order- and split-independent room signature: polygon with collinear vertices removed, rotated to start at the
 *  lexicographically smallest vertex, orientation normalised; area and label names. */
export function roomSignature(s: SpatialState, level = 'L0', digits = 6): string {
  const rooms = deriveRooms(s, level).map((r) => {
    let poly = r.polygon.map((p) => [+p[0].toFixed(digits), +p[1].toFixed(digits)] as Vec2);
    poly = poly.filter((p, i) => {
      const a = nth(poly, (i - 1 + poly.length) % poly.length),
        b = nth(poly, (i + 1) % poly.length);
      return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-9;
    });
    let k = 0;
    for (let i = 1; i < poly.length; i++) {
      const pi = nth(poly, i),
        pk = nth(poly, k);
      if (pi[0] < pk[0] || (pi[0] === pk[0] && pi[1] < pk[1])) k = i;
    }
    poly = [...poly.slice(k), ...poly.slice(0, k)];
    if (poly.length > 2) {
      const first = nth(poly, 0),
        second = nth(poly, 1),
        last = nth(poly, poly.length - 1);
      if (second[0] > last[0] || (second[0] === last[0] && second[1] > last[1]))
        poly = [first, ...poly.slice(1).reverse()];
    }
    const names = r.labelIds
      .map((id) => must(s.labels[id], `label ${id}`).name)
      .sort()
      .join('+');
    return `${names}|${r.area.toFixed(4)}|${poly.map((p) => p.join(',')).join(' ')}`;
  });
  return rooms.sort().join('\n');
}
