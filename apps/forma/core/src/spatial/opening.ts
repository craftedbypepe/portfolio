// Stage A 3B-05 · Opening offset convention (Agent B, Claude Opus 5.5).
// CANONICAL (recommended): `offset` = distance in metres from wall.a to the opening CENTRE, measured along
// the wall axis. Legacy fixtures (SIE-26 demo JSON, GPT-6 spike3 builder, both spike4 sketchers) use the
// distance from wall.a to the opening START. These helpers are the only place the conversion happens.
import { type Vec2, type Wall, type Opening, sub, len, wallLength } from './state.js';

export type OffsetAnchor = 'start' | 'centre';

/** start -> centre */
export const startToCentre = (start: number, width: number) => start + width / 2;
/** centre -> start */
export const centreToStart = (centre: number, width: number) => centre - width / 2;

/** Interval [s, e] along the wall from wall.a, for a canonical (centre) opening. */
export function interval(o: Pick<Opening, 'offset' | 'width'>): { s: number; e: number } {
  return { s: o.offset - o.width / 2, e: o.offset + o.width / 2 };
}

export function unit(w: Pick<Wall, 'a' | 'b'>): Vec2 {
  const d = sub(w.b, w.a);
  const L = len(d);
  return [d[0] / L, d[1] / L];
}
export const along = (w: Pick<Wall, 'a' | 'b'>, t: number): Vec2 => {
  const u = unit(w);
  return [w.a[0] + u[0] * t, w.a[1] + u[1] * t];
};

/** World-space endpoints and centre of a canonical opening on its host wall. */
export function openingWorld(
  o: Pick<Opening, 'offset' | 'width'>,
  w: Pick<Wall, 'a' | 'b'>,
): { s: Vec2; e: Vec2; c: Vec2 } {
  const { s, e } = interval(o);
  return { s: along(w, s), e: along(w, e), c: along(w, o.offset) };
}

/** Distance from wall.a of the orthogonal projection of world point p onto the wall line. */
export function project(w: Pick<Wall, 'a' | 'b'>, p: Vec2): number {
  const u = unit(w);
  return (p[0] - w.a[0]) * u[0] + (p[1] - w.a[1]) * u[1];
}

/** Migration rule (legacy -> canonical). The source anchor MUST be known from the source schema/fixture origin;
 *  there is no safe way to infer it from the numbers alone. */
export interface LegacyOpening {
  id: string;
  wallId: string;
  offset: number;
  width: number;
  height: number;
  sill: number;
  kind?: 'door' | 'window';
  type?: 'door' | 'window';
}
export function migrateOpening(o: LegacyOpening, anchor: OffsetAnchor): Omit<Opening, 'prov'> {
  const kind = (o.kind ?? o.type) as Opening['kind']; // unchecked, as in Stage A: the caller supplies kind or type
  return {
    id: o.id,
    wallId: o.wallId,
    kind,
    offset: anchor === 'start' ? startToCentre(o.offset, o.width) : o.offset,
    width: o.width,
    height: o.height,
    sill: o.sill,
  };
}
/** Canonical -> legacy start (only for exporting to an old consumer, e.g. a start-based builder). */
export function exportStart(o: Pick<Opening, 'offset' | 'width'>): number {
  return centreToStart(o.offset, o.width);
}

/** Reversal rule: swapping wall.a/b maps centre c -> L - c (width-independent). Start convention needs s -> L - s - w. */
export const reverseCentre = (c: number, L: number) => L - c;
export const reverseStart = (s: number, w: number, L: number) => L - s - w;

export { wallLength };
