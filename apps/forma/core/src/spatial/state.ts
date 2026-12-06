// Canonical spatial state (prototype for SIE-98 / SIE-99). Agent B — Claude Opus 5.5.
// Design: walls + openings + room LABELS are canonical; room polygons/areas are DERIVED from the wall
// graph (planar faces), so a geometry edit can never leave a stale room outline. Units: metres.
// Plain TypeScript (erasable syntax only). Ported to @portfolio/forma-core (SIE-119); strict-mode fixes only.
import { listAt, must, nth } from './util.js';

export type Vec2 = [number, number];
export type Source = 'detected' | 'user' | 'sketcher' | 'cad' | 'proposal';
export interface Provenance {
  source: Source;
  confidence: number;
  ref?: string;
} // ref: source image region / DXF handle / proposal id

export interface Wall {
  id: string;
  a: Vec2;
  b: Vec2;
  thickness: number;
  height: number;
  level: string;
  prov: Provenance;
}
export interface Opening {
  id: string;
  wallId: string;
  kind: 'door' | 'window';
  /** distance from wall.a to the opening CENTRE along the wall (m) */
  offset: number;
  width: number;
  height: number;
  sill: number;
  prov: Provenance;
}
export interface RoomLabel {
  id: string;
  name: string;
  at: Vec2;
  level: string;
  prov: Provenance;
}
/** Typed/imported dimension that must survive edits (F-23). */
export interface LockedLength {
  id: string;
  wallId: string;
  length: number;
  tolerance: number;
}

export interface SpatialState {
  schema: 'forma.spatial/0.1';
  revision: number;
  units: 'm';
  scale: {
    confirmed: boolean;
    method: 'dimension' | 'area' | 'sketcher' | 'cad' | 'none';
    pxPerM?: number;
  };
  levels: { id: string; elevation: number }[];
  walls: Record<string, Wall>;
  openings: Record<string, Opening>;
  labels: Record<string, RoomLabel>;
  constraints: { locked: Record<string, LockedLength> };
}

export const EPS = 1e-6;
export const sub = (p: Vec2, q: Vec2): Vec2 => [p[0] - q[0], p[1] - q[1]];
export const len = (v: Vec2) => Math.hypot(v[0], v[1]);
export const wallLength = (w: Wall) => len(sub(w.b, w.a));
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];

/** Proper or touching intersection of segments p1p2 and q1q2; returns parameter t on p and u on q. */
export function segIntersect(
  p1: Vec2,
  p2: Vec2,
  q1: Vec2,
  q2: Vec2,
): { t: number; u: number } | null {
  const r = sub(p2, p1),
    s = sub(q2, q1);
  const d = cross(r, s);
  if (Math.abs(d) < EPS) return null; // parallel/collinear handled elsewhere
  const qp = sub(q1, p1);
  const t = cross(qp, s) / d,
    u = cross(qp, r) / d;
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
  return { t, u };
}

export function polygonArea(poly: Vec2[]): number {
  // signed (CCW positive in y-up; plan y is down)
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = nth(poly, i),
      q = nth(poly, (i + 1) % poly.length);
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
}
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = nth(poly, i),
      [xj, yj] = nth(poly, j);
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

/** Derive rooms as bounded faces of the planar wall graph of one level (walls split at every intersection). */
export function deriveFaces(state: SpatialState, level: string): Vec2[][] {
  const walls = Object.values(state.walls).filter((w) => w.level === level);
  const key = (p: Vec2) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
  const nodes = new Map<string, Vec2>();
  const edges: [string, string][] = [];
  // Stage A fix: Phase 2 rounded the split parameter t to 6 decimals, so a T-junction node was placed up to
  // 1e-6 x wall length away from the exact stem endpoint and its value depended on wall order (3.6 um measured).
  // Now: exact t, tolerance-based de-duplication, and computed points snap to an existing wall endpoint (exact data).
  const ends = walls.flatMap((w) => [w.a, w.b]);
  const snapPt = (p: Vec2): Vec2 => {
    for (const e of ends)
      if (Math.abs(e[0] - p[0]) < 1e-6 && Math.abs(e[1] - p[1]) < 1e-6) return [e[0], e[1]];
    return p;
  };
  for (const w of walls) {
    const L = wallLength(w);
    if (L < 1e-9) continue;
    const ts = [0, 1];
    for (const o of walls) {
      if (o === w) continue;
      const x = segIntersect(w.a, w.b, o.a, o.b);
      if (x) ts.push(Math.min(1, Math.max(0, x.t)));
    }
    ts.sort((a, b) => a - b);
    const uniq: number[] = [];
    for (const t of ts)
      if (!uniq.length || (t - nth(uniq, uniq.length - 1)) * L > 1e-7) uniq.push(t);
    uniq[0] = 0;
    uniq[uniq.length - 1] = 1; // keep exact wall ends
    const at = (t: number): Vec2 =>
      t === 0
        ? [w.a[0], w.a[1]]
        : t === 1
          ? [w.b[0], w.b[1]]
          : snapPt([w.a[0] + (w.b[0] - w.a[0]) * t, w.a[1] + (w.b[1] - w.a[1]) * t]);
    for (let i = 0; i + 1 < uniq.length; i++) {
      const p = at(nth(uniq, i)),
        q = at(nth(uniq, i + 1));
      if (len(sub(q, p)) < 1e-4) continue;
      if (!nodes.has(key(p))) nodes.set(key(p), p);
      if (!nodes.has(key(q))) nodes.set(key(q), q);
      edges.push([key(p), key(q)]);
    }
  }
  // half-edge face walk: at each node sort outgoing edges by angle; next = previous in CCW order of the twin
  const out = new Map<string, string[]>();
  for (const [u, v] of edges) {
    listAt(out, u).push(v);
    listAt(out, v).push(u);
  }
  const ang = (u: string, v: string) => {
    const d = sub(must(nodes.get(v), `node ${v}`), must(nodes.get(u), `node ${u}`));
    return Math.atan2(d[1], d[0]);
  };
  for (const [u, vs] of out) vs.sort((a, b) => ang(u, a) - ang(u, b));
  const used = new Set<string>();
  const faces: Vec2[][] = [];
  for (const [u0, vs] of out)
    for (const v0 of vs) {
      if (used.has(`${u0}>${v0}`)) continue;
      const face: Vec2[] = [];
      let u = u0,
        v = v0,
        guard = 0;
      while (!used.has(`${u}>${v}`) && guard++ < 10000) {
        used.add(`${u}>${v}`);
        face.push(must(nodes.get(u), `node ${u}`));
        const around = must(out.get(v), `edges at ${v}`);
        const i = around.indexOf(u);
        const w = nth(around, (i - 1 + around.length) % around.length); // turn: next edge clockwise from twin
        u = v;
        v = w;
      }
      if (face.length >= 3) faces.push(face);
    }
  // with y-down coordinates, bounded faces come out with one orientation; keep positive-area faces, drop the outer face(s)
  return faces.filter((f) => polygonArea(f) > 1e-3);
}

export interface DerivedRoom {
  faceIndex: number;
  polygon: Vec2[];
  area: number;
  labelIds: string[];
  name: string | null;
}
export function deriveRooms(state: SpatialState, level: string): DerivedRoom[] {
  const faces = deriveFaces(state, level);
  const labels = Object.values(state.labels).filter((l) => l.level === level);
  return faces
    .map((polygon, faceIndex) => {
      const inside = labels.filter((l) => pointInPolygon(l.at, polygon));
      return {
        faceIndex,
        polygon,
        area: Math.abs(polygonArea(polygon)),
        labelIds: inside.map((l) => l.id),
        name: inside[0]?.name ?? null,
      };
    })
    .sort((a, b) => b.area - a.area);
}

export const clone = <T>(x: T): T => structuredClone(x);
/** Stable content hash for equality checks (sorted keys). */
export function stableStringify(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stableStringify).join(',')}]`;
  if (x && typeof x === 'object')
    return `{${Object.keys(x as object)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + stableStringify((x as Record<string, unknown>)[k]))
      .join(',')}}`;
  return JSON.stringify(x);
}
