// Geometry proposals as typed semantic commands + transactional apply, diff, undo/redo, alternatives (SIE-99).
// Stage A copy (3B-05, Agent B — Claude Opus 5.5). Changes vs Phase 2 (baseline/commands.ts):
//  + splitWall / mergeWalls / reverseWall commands that keep every opening at the same WORLD position
//  + setWallEnd and junction-following ends keep openings fixed (distance from the fixed end)
//  + stale-preview check uses a content hash of the base state (fixes the undo-then-edit ABA case where
//    revision numbers repeat), in addition to the revision
//  + grouped edits: beginGroup/endGroup/abortGroup coalesce several accepts into ONE undo step
import {
  type SpatialState,
  type Wall,
  type Opening,
  type RoomLabel,
  type Vec2,
  clone,
  deriveRooms,
  stableStringify,
  wallLength,
  sub,
  len,
} from './state.js';
import { validate, type Issue } from './validate.js';
import { moveEnd } from './topology.js';
import { project, reverseCentre } from './opening.js';
import { nth, removeKey } from './util.js';

export type Command =
  | { op: 'addWall'; wall: Omit<Wall, 'prov'> }
  | { op: 'moveWall'; id: string; delta: Vec2 } // translate both ends; connected wall ends follow
  | { op: 'setWallEnd'; id: string; end: 'a' | 'b'; to: Vec2 }
  | { op: 'deleteWall'; id: string } // cascades its openings
  | { op: 'splitWall'; id: string; at: number; newId: string } // at = metres from wall.a; first part keeps id
  | { op: 'mergeWalls'; keep: string; remove: string } // collinear, end-to-end, same section; keeps `keep` direction
  | { op: 'reverseWall'; id: string }
  | { op: 'addOpening'; opening: Omit<Opening, 'prov'> }
  | {
      op: 'updateOpening';
      id: string;
      patch: Partial<Pick<Opening, 'offset' | 'width' | 'height' | 'sill' | 'kind'>>;
    }
  | { op: 'deleteOpening'; id: string }
  | { op: 'renameRoom'; labelId: string; name: string }
  | { op: 'addRoomLabel'; label: Omit<RoomLabel, 'prov'> };

export interface Proposal {
  id: string;
  title: string;
  rationale?: string;
  commands: Command[];
  author: 'ai' | 'user';
}

type Coll = 'walls' | 'openings' | 'labels';
export interface EntityChange {
  coll: Coll;
  id: string;
  before: unknown | null;
  after: unknown | null;
}
export interface Changeset {
  proposalId: string;
  changes: EntityChange[];
  fromRevision: number;
  toRevision: number;
}

export class CommandError extends Error {}
const SAME = 1e-6;
const near = (p: Vec2, q: Vec2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < SAME;

function applyCommand(s: SpatialState, c: Command, pid: string): void {
  const prov = { source: 'proposal' as const, confidence: 1, ref: pid };
  const need = <T>(x: T | undefined, what: string): T => {
    if (x === undefined) throw new CommandError(`unknown ${what}`);
    return x;
  };
  const lockedOn = (wid: string) =>
    Object.values(s.constraints.locked).find((k) => k.wallId === wid);
  switch (c.op) {
    case 'addWall':
      if (s.walls[c.wall.id]) throw new CommandError(`wall ${c.wall.id} exists`);
      s.walls[c.wall.id] = { ...c.wall, prov };
      break;
    case 'moveWall': {
      const w = need(s.walls[c.id], `wall ${c.id}`);
      const olda: Vec2 = [...w.a],
        oldb: Vec2 = [...w.b];
      w.a = [w.a[0] + c.delta[0], w.a[1] + c.delta[1]];
      w.b = [w.b[0] + c.delta[0], w.b[1] + c.delta[1]];
      w.prov = prov;
      for (const o of Object.values(s.walls))
        if (o !== w)
          for (const e of ['a', 'b'] as const) {
            if (near(o[e], olda)) moveEnd(s, o, e, [...w.a]);
            else if (near(o[e], oldb)) moveEnd(s, o, e, [...w.b]);
            else if (onSegment(o[e], olda, oldb))
              moveEnd(s, o, e, [o[e][0] + c.delta[0], o[e][1] + c.delta[1]]); // T-junction end follows
          }
      break;
    }
    case 'setWallEnd': {
      const w = need(s.walls[c.id], `wall ${c.id}`);
      moveEnd(s, w, c.end, [...c.to]);
      w.prov = prov;
      break;
    }
    case 'deleteWall': {
      need(s.walls[c.id], `wall ${c.id}`);
      const k = lockedOn(c.id);
      if (k) throw new CommandError(`wall ${c.id} carries locked dimension ${k.id}`);
      removeKey(s.walls, c.id);
      for (const o of Object.values(s.openings)) if (o.wallId === c.id) removeKey(s.openings, o.id);
      break;
    }
    case 'splitWall': {
      const w = need(s.walls[c.id], `wall ${c.id}`);
      const L = wallLength(w);
      if (s.walls[c.newId]) throw new CommandError(`wall ${c.newId} exists`);
      if (!(c.at > SAME && c.at < L - SAME))
        throw new CommandError(`split point ${c.at} is not inside wall ${c.id}`);
      const k = lockedOn(c.id);
      if (k)
        throw new CommandError(
          `wall ${c.id} carries locked dimension ${k.id}; split would change it`,
        );
      const u: Vec2 = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L];
      const p: Vec2 = [w.a[0] + u[0] * c.at, w.a[1] + u[1] * c.at];
      const hosted = Object.values(s.openings).filter((o) => o.wallId === w.id);
      for (const o of hosted) {
        const st = o.offset - o.width / 2,
          en = o.offset + o.width / 2;
        if (st < c.at - SAME && en > c.at + SAME)
          throw new CommandError(`split point ${c.at} cuts through opening ${o.id}`);
      }
      const second: Wall = { ...clone(w), id: c.newId, a: p, b: [...w.b] as Vec2 }; // provenance kept: geometry unchanged
      w.b = [...p];
      s.walls[c.newId] = second;
      for (const o of hosted)
        if (o.offset - o.width / 2 >= c.at - SAME) {
          o.wallId = c.newId;
          o.offset -= c.at;
        }
      break;
    }
    case 'mergeWalls': {
      const k1 = need(s.walls[c.keep], `wall ${c.keep}`),
        k2 = need(s.walls[c.remove], `wall ${c.remove}`);
      if (k1 === k2) throw new CommandError('cannot merge a wall with itself');
      if (
        k1.level !== k2.level ||
        Math.abs(k1.thickness - k2.thickness) > SAME ||
        Math.abs(k1.height - k2.height) > SAME
      )
        throw new CommandError(
          `walls ${c.keep} and ${c.remove} differ in level, thickness or height`,
        );
      for (const id of [c.keep, c.remove]) {
        const k = lockedOn(id);
        if (k) throw new CommandError(`wall ${id} carries locked dimension ${k.id}`);
      }
      const shared = (['a', 'b'] as const).flatMap((e1) =>
        (['a', 'b'] as const).filter((e2) => near(k1[e1], k2[e2])).map((e2) => [e1, e2] as const),
      );
      if (shared.length !== 1)
        throw new CommandError(`walls ${c.keep} and ${c.remove} do not share exactly one end`);
      const [e1, e2] = nth(shared, 0);
      const far2 = e2 === 'a' ? k2.b : k2.a;
      const d1 = sub(k1.b, k1.a),
        d2 = sub(far2, k1[e1]);
      const crossN = Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) / (len(d1) * len(d2));
      const sameSide = (d1[0] * d2[0] + d1[1] * d2[1]) * (e1 === 'b' ? 1 : -1) > 0;
      if (crossN > 1e-9 || !sameSide)
        throw new CommandError(`walls ${c.keep} and ${c.remove} are not collinear end-to-end`);
      const worldC = Object.values(s.openings)
        .filter((o) => o.wallId === k2.id)
        .map((o) => {
          const L2 = wallLength(k2);
          const t = o.offset / L2;
          return {
            o,
            c: [k2.a[0] + (k2.b[0] - k2.a[0]) * t, k2.a[1] + (k2.b[1] - k2.a[1]) * t] as Vec2,
          };
        });
      if (e1 === 'b') k1.b = [...far2];
      else moveEnd(s, k1, 'a', [...far2]);
      for (const { o, c: wc } of worldC) {
        o.wallId = k1.id;
        o.offset = project(k1, wc);
      }
      removeKey(s.walls, k2.id);
      break;
    }
    case 'reverseWall': {
      const w = need(s.walls[c.id], `wall ${c.id}`);
      const L = wallLength(w);
      [w.a, w.b] = [w.b, w.a];
      for (const o of Object.values(s.openings))
        if (o.wallId === w.id) o.offset = reverseCentre(o.offset, L);
      break;
    }
    case 'addOpening':
      if (s.openings[c.opening.id]) throw new CommandError(`opening ${c.opening.id} exists`);
      need(s.walls[c.opening.wallId], `wall ${c.opening.wallId}`);
      s.openings[c.opening.id] = { ...c.opening, prov };
      break;
    case 'updateOpening': {
      const o = need(s.openings[c.id], `opening ${c.id}`);
      Object.assign(o, c.patch, { prov });
      break;
    }
    case 'deleteOpening':
      need(s.openings[c.id], `opening ${c.id}`);
      removeKey(s.openings, c.id);
      break;
    case 'renameRoom': {
      const l = need(s.labels[c.labelId], `room label ${c.labelId}`);
      l.name = c.name;
      l.prov = prov;
      break;
    }
    case 'addRoomLabel':
      if (s.labels[c.label.id]) throw new CommandError(`label ${c.label.id} exists`);
      s.labels[c.label.id] = { ...c.label, prov };
      break;
    default:
      throw new CommandError(`unsupported op ${(c as { op: string }).op}`);
  }
}
function onSegment(p: Vec2, a: Vec2, b: Vec2) {
  const ab: Vec2 = [b[0] - a[0], b[1] - a[1]],
    ap: Vec2 = [p[0] - a[0], p[1] - a[1]];
  const L2 = ab[0] ** 2 + ab[1] ** 2,
    t = (ap[0] * ab[0] + ap[1] * ab[1]) / L2;
  return t > 1e-6 && t < 1 - 1e-6 && Math.abs(ap[0] * ab[1] - ap[1] * ab[0]) / Math.sqrt(L2) < 1e-6;
}

function diff(before: SpatialState, after: SpatialState): EntityChange[] {
  const out: EntityChange[] = [];
  for (const coll of ['walls', 'openings', 'labels'] as Coll[]) {
    const A = before[coll] as Record<string, unknown>,
      B = after[coll] as Record<string, unknown>;
    for (const id of new Set([...Object.keys(A), ...Object.keys(B)])) {
      const a = A[id] ?? null,
        b = B[id] ?? null;
      if (stableStringify(a) !== stableStringify(b)) out.push({ coll, id, before: a, after: b });
    }
  }
  return out;
}
function patch(s: SpatialState, changes: EntityChange[], dir: 'before' | 'after'): void {
  for (const ch of changes) {
    const coll = s[ch.coll] as Record<string, unknown>;
    const v = ch[dir];
    if (v === null) removeKey(coll, ch.id);
    else coll[ch.id] = clone(v);
  }
}

export interface Preview {
  ok: boolean;
  proposal: Proposal;
  candidate?: SpatialState;
  changes: EntityChange[];
  newErrors: Issue[];
  newWarnings: Issue[];
  rejectedReason?: string | undefined;
  baseHash: string;
  summary: {
    rooms: { name: string | null; before: number | null; after: number | null }[];
    wallLengthDelta: number;
  };
}
const issueKey = (i: Issue) => `${i.code}|${[...i.ids].sort().join(',')}`;
export const stateHash = (s: SpatialState) => stableStringify(s);

/** Dry-run a proposal: never mutates `base`. Rejects on command error or on any NEW validation error. */
export function preview(base: SpatialState, p: Proposal): Preview {
  const cand = clone(base);
  const baseHash = stateHash(base);
  const empty = { rooms: [], wallLengthDelta: 0 };
  try {
    for (const c of p.commands) applyCommand(cand, c, p.id);
  } catch (e) {
    return {
      ok: false,
      proposal: p,
      changes: [],
      newErrors: [],
      newWarnings: [],
      rejectedReason: (e as Error).message,
      summary: empty,
      baseHash,
    };
  }
  const baseKeys = new Set(validate(base).map(issueKey));
  const issues = validate(cand).filter((i) => !baseKeys.has(issueKey(i)));
  const newErrors = issues.filter((i) => i.severity === 'error'),
    newWarnings = issues.filter((i) => i.severity === 'warning');
  const changes = diff(base, cand);
  const summary = {
    rooms: roomDelta(base, cand),
    wallLengthDelta: totalWall(cand) - totalWall(base),
  };
  return {
    ok: newErrors.length === 0,
    proposal: p,
    candidate: cand,
    changes,
    newErrors,
    newWarnings,
    summary,
    baseHash,
    rejectedReason: newErrors.length ? newErrors.map((e) => e.message).join('; ') : undefined,
  };
}
const totalWall = (s: SpatialState) =>
  Object.values(s.walls).reduce((t, w) => t + wallLength(w), 0);
function roomDelta(a: SpatialState, b: SpatialState) {
  const lv = nth(a.levels, 0).id;
  const ra = deriveRooms(a, lv),
    rb = deriveRooms(b, lv);
  const names = new Set([...ra, ...rb].map((r) => r.name ?? '(unnamed)'));
  return [...names].map((n) => ({
    name: n,
    before: ra.find((r) => (r.name ?? '(unnamed)') === n)?.area ?? null,
    after: rb.find((r) => (r.name ?? '(unnamed)') === n)?.area ?? null,
  }));
}

/** Coalesce consecutive changesets into one: earliest `before`, latest `after` per entity; drop net no-ops. */
export function coalesce(list: Changeset[], proposalId: string): Changeset | null {
  if (!list.length) return null;
  const m = new Map<string, EntityChange>();
  for (const cs of list)
    for (const ch of cs.changes) {
      const k = `${ch.coll}/${ch.id}`;
      const prev = m.get(k);
      m.set(k, prev ? { ...prev, after: ch.after } : { ...ch });
    }
  const changes = [...m.values()].filter(
    (ch) => stableStringify(ch.before) !== stableStringify(ch.after),
  );
  if (!changes.length) return null;
  return {
    proposalId,
    changes,
    fromRevision: nth(list, 0).fromRevision,
    toRevision: nth(list, 0).fromRevision + 1,
  };
}

/** Single-user document with linear undo/redo of committed changesets. */
export class SpatialDoc {
  state: SpatialState;
  private undoStack: Changeset[] = [];
  private redoStack: Changeset[] = [];
  private group: { label: string; start: number } | null = null;
  constructor(s: SpatialState) {
    this.state = clone(s);
  }
  accept(pv: Preview): Changeset {
    if (!pv.ok || !pv.candidate)
      throw new CommandError(
        `cannot accept rejected proposal ${pv.proposal.id}: ${pv.rejectedReason}`,
      );
    if (pv.candidate.revision !== this.state.revision)
      throw new CommandError('stale preview: state changed since preview');
    if (pv.baseHash !== stateHash(this.state))
      throw new CommandError('stale preview: base content differs (revision reused after undo)');
    const cs: Changeset = {
      proposalId: pv.proposal.id,
      changes: pv.changes,
      fromRevision: this.state.revision,
      toRevision: this.state.revision + 1,
    };
    patch(this.state, cs.changes, 'after');
    this.state.revision = cs.toRevision;
    this.undoStack.push(cs);
    this.redoStack = [];
    return cs;
  }
  undo(): Changeset | null {
    if (this.group) throw new CommandError('finish or abort the edit group before undo');
    const cs = this.undoStack.pop();
    if (!cs) return null;
    patch(this.state, cs.changes, 'before');
    this.state.revision = cs.fromRevision;
    this.redoStack.push(cs);
    return cs;
  }
  redo(): Changeset | null {
    if (this.group) throw new CommandError('finish or abort the edit group before redo');
    const cs = this.redoStack.pop();
    if (!cs) return null;
    patch(this.state, cs.changes, 'after');
    this.state.revision = cs.toRevision;
    this.undoStack.push(cs);
    return cs;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get depth() {
    return this.undoStack.length;
  }
  /** Read-only view of the log for invariant checks. */
  log(): readonly Changeset[] {
    return this.undoStack;
  }
  beginGroup(label: string) {
    if (this.group) throw new CommandError('groups do not nest');
    this.group = { label, start: this.undoStack.length };
  }
  endGroup(): Changeset | null {
    const g = this.group;
    if (!g) throw new CommandError('no open group');
    this.group = null;
    const parts = this.undoStack.splice(g.start);
    const cs = coalesce(parts, g.label);
    const rev0 = parts.length ? nth(parts, 0).fromRevision : this.state.revision;
    if (cs) {
      this.undoStack.push(cs);
      this.state.revision = cs.toRevision;
    } else this.state.revision = rev0;
    return cs;
  }
  abortGroup() {
    const g = this.group;
    if (!g) throw new CommandError('no open group');
    this.group = null;
    const parts = this.undoStack.splice(g.start);
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = nth(parts, i);
      patch(this.state, part.changes, 'before');
      this.state.revision = part.fromRevision;
    }
  }
}

/** F-31: alternatives are previews against the same immutable baseline; compare without committing. */
export function compareAlternatives(base: SpatialState, proposals: Proposal[]) {
  return proposals.map((p) => {
    const pv = preview(base, p);
    return {
      id: p.id,
      title: p.title,
      ok: pv.ok,
      rejectedReason: pv.rejectedReason,
      rooms: pv.summary.rooms,
      wallLengthDelta: +pv.summary.wallLengthDelta.toFixed(3),
      newWarnings: pv.newWarnings.map((w) => w.code),
      changed: pv.changes.length,
    };
  });
}
