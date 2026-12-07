// Deterministic geometric validation (SIE-98). Stage A copy: + unsnapped-junction warning, zero-length guard. Errors block apply; warnings become review items.
import {
  type SpatialState,
  type Wall,
  deriveRooms,
  segIntersect,
  sub,
  len,
  wallLength,
  EPS,
} from './state.js';
import { listAt, nth } from './util.js';

export type Severity = 'error' | 'warning';
export interface Issue {
  code: string;
  severity: Severity;
  ids: string[];
  message: string;
}

export const RULES = {
  minWall: 0.1, // m
  door: { min: 0.6, max: 1.5, warnBelow: 0.8 }, // 0.8 m ~ common accessible clear width guidance; warning only
  window: { min: 0.3, max: 4 },
  openingGap: 0.05, // m between openings on one wall
  minRoomArea: 0.5, // m²
};

export function validate(s: SpatialState): Issue[] {
  const issues: Issue[] = [];
  const add = (code: string, severity: Severity, ids: string[], message: string) =>
    issues.push({ code, severity, ids, message });
  const levels = new Set(s.levels.map((l) => l.id));
  const walls = Object.values(s.walls);
  for (const w of walls) {
    if (!levels.has(w.level))
      add('unknown-level', 'error', [w.id], `Wall ${w.id} is on unknown level ${w.level}`);
    if (wallLength(w) < RULES.minWall)
      add('short-wall', 'error', [w.id], `Wall ${w.id} is shorter than ${RULES.minWall} m`);
    if (!(w.thickness > 0 && w.height > 0))
      add('bad-wall-size', 'error', [w.id], `Wall ${w.id} needs positive thickness and height`);
  }
  // collinear overlaps (duplicate walls) — crossings are legal junctions in the planar model
  for (let i = 0; i < walls.length; i++)
    for (let j = i + 1; j < walls.length; j++) {
      const a = nth(walls, i),
        b = nth(walls, j);
      if (a.level !== b.level) continue;
      if (collinearOverlap(a, b) > 0.05)
        add('overlapping-walls', 'error', [a.id, b.id], `Walls ${a.id} and ${b.id} overlap`);
    }
  // dangling ends: endpoint not touching another wall (open room risk)
  for (const w of walls)
    for (const end of [w.a, w.b]) {
      const touches = walls.some(
        (o) => o !== w && o.level === w.level && distPointSeg(end, o.a, o.b) < 0.02,
      );
      if (!touches)
        add(
          'dangling-end',
          'warning',
          [w.id],
          `Wall ${w.id} has a free end at (${end[0].toFixed(2)}, ${end[1].toFixed(2)})`,
        );
      // Stage A: an end that is NEAR another wall but not ON it looks joined to the validator but leaves the derived
      // room open (face derivation needs exact junctions). Flag it so detection/import heals it (topology.healJunctions).
      else if (
        !walls.some((o) => o !== w && o.level === w.level && distPointSeg(end, o.a, o.b) <= 1e-6)
      )
        add(
          'unsnapped-junction',
          'warning',
          [w.id],
          `Wall ${w.id} nearly meets another wall at (${end[0].toFixed(2)}, ${end[1].toFixed(2)}) but is not joined`,
        );
    }
  // openings
  const byWall = new Map<string, { id: string; s: number; e: number }[]>();
  for (const o of Object.values(s.openings)) {
    const w = s.walls[o.wallId];
    if (!w) {
      add(
        'opening-unknown-wall',
        'error',
        [o.id],
        `Opening ${o.id} references missing wall ${o.wallId}`,
      );
      continue;
    }
    const L = wallLength(w),
      st = o.offset - o.width / 2,
      en = o.offset + o.width / 2;
    if (st < -EPS || en > L + EPS)
      add(
        'opening-outside-wall',
        'error',
        [o.id, w.id],
        `Opening ${o.id} extends past the end of wall ${w.id}`,
      );
    if (o.sill < 0 || o.sill + o.height > w.height + EPS)
      add('opening-height', 'error', [o.id], `Opening ${o.id} does not fit the wall height`);
    if (o.kind === 'door') {
      if (o.width < RULES.door.min || o.width > RULES.door.max)
        add(
          'door-width',
          'error',
          [o.id],
          `Door ${o.id} width ${o.width} m is outside ${RULES.door.min}–${RULES.door.max} m`,
        );
      else if (o.width < RULES.door.warnBelow)
        add(
          'door-narrow',
          'warning',
          [o.id],
          `Door ${o.id} is narrower than ${RULES.door.warnBelow} m`,
        );
    } else if (o.width < RULES.window.min || o.width > RULES.window.max)
      add('window-width', 'error', [o.id], `Window ${o.id} width is implausible`);
    listAt(byWall, w.id).push({ id: o.id, s: st, e: en });
  }
  for (const [wid, list] of byWall) {
    list.sort((a, b) => a.s - b.s);
    for (let i = 1; i < list.length; i++) {
      const prev = nth(list, i - 1),
        cur = nth(list, i);
      if (cur.s < prev.e + RULES.openingGap)
        add(
          'openings-overlap',
          'error',
          [prev.id, cur.id, wid],
          `Openings ${prev.id} and ${cur.id} overlap on wall ${wid}`,
        );
    }
  }
  // locked dimensions (F-23)
  for (const c of Object.values(s.constraints.locked)) {
    const w = s.walls[c.wallId];
    if (!w)
      add(
        'locked-wall-missing',
        'error',
        [c.id],
        `Locked dimension ${c.id} lost its wall ${c.wallId}`,
      );
    else if (Math.abs(wallLength(w) - c.length) > c.tolerance)
      add(
        'locked-length',
        'error',
        [c.id, w.id],
        `Wall ${w.id} must stay ${c.length} m (typed dimension)`,
      );
  }
  // rooms (derived): closure + labels
  for (const lv of s.levels) {
    const rooms = deriveRooms(s, lv.id);
    for (const r of rooms) {
      if (r.area < RULES.minRoomArea)
        add(
          'tiny-room',
          'warning',
          r.labelIds,
          `A room of ${r.area.toFixed(2)} m² looks accidental`,
        );
      if (r.labelIds.length === 0)
        add('unlabelled-room', 'warning', [], `Room of ${r.area.toFixed(1)} m² has no name`);
      if (r.labelIds.length > 1)
        add(
          'label-conflict',
          'warning',
          r.labelIds,
          `One room has several names: ${r.labelIds.join(', ')}`,
        );
    }
    for (const l of Object.values(s.labels).filter((x) => x.level === lv.id))
      if (!rooms.some((r) => r.labelIds.includes(l.id)))
        add('room-not-closed', 'warning', [l.id], `"${l.name}" is not inside a closed room`);
  }
  return issues;
}

function distPointSeg(p: [number, number], a: [number, number], b: [number, number]) {
  const ab = sub(b, a),
    L2 = ab[0] ** 2 + ab[1] ** 2;
  if (L2 < EPS) return len(sub(p, a));
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / L2));
  return len(sub(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]));
}
function collinearOverlap(a: Wall, b: Wall): number {
  const u = sub(a.b, a.a),
    L = len(u);
  if (L < EPS || len(sub(b.b, b.a)) < EPS) return 0;
  /* Stage A: zero-length walls are reported as short-wall, not NaN maths */ const d: [
    number,
    number,
  ] = [u[0] / L, u[1] / L];
  const v = sub(b.b, b.a);
  if (Math.abs(d[0] * v[1] - d[1] * v[0]) / len(v) > 1e-3) return 0;
  if (
    distPointSeg(b.a, a.a, [a.a[0] + d[0] * 1e6, a.a[1] + d[1] * 1e6]) > 0.02 &&
    distPointSeg(b.a, a.a, [a.a[0] - d[0] * 1e6, a.a[1] - d[1] * 1e6]) > 0.02
  )
    return 0;
  const t1 = (b.a[0] - a.a[0]) * d[0] + (b.a[1] - a.a[1]) * d[1],
    t2 = (b.b[0] - a.a[0]) * d[0] + (b.b[1] - a.a[1]) * d[1];
  return Math.max(0, Math.min(L, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2)));
}
export { segIntersect };
