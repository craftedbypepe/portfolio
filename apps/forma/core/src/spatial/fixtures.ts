// Stage A 3B-05 shared test fixtures + deterministic PRNG (Agent B, Claude Opus 5.5).
// No dependencies: a seeded mulberry32 generator replaces a property-testing library.
// Ported to the monorepo (SIE-119): the Stage A result recorder (JSON files under out/) is not ported;
// the tests assert the same properties directly.
import type { SpatialState, Vec2, Wall } from './state.js';
import type { Proposal } from './commands.js';

export const det = { source: 'detected' as const, confidence: 0.9 };
export const W = (id: string, a: Vec2, b: Vec2, extra: Partial<Wall> = {}): Wall => ({
  id,
  a,
  b,
  thickness: 0.15,
  height: 2.7,
  level: 'L0',
  prov: det,
  ...extra,
});
export const P = (id: string, commands: Proposal['commands'], title = id): Proposal => ({
  id,
  title,
  commands,
  author: 'ai',
});

/** Same 8 x 6 m two-room baseline as the Phase 2 cases (cases.test.ts). Openings use the CENTRE convention. */
export function baseline(): SpatialState {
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
export function emptyState(): SpatialState {
  return {
    schema: 'forma.spatial/0.1',
    revision: 0,
    units: 'm',
    scale: { confirmed: true, method: 'dimension' },
    levels: [{ id: 'L0', elevation: 0 }],
    walls: {},
    openings: {},
    labels: {},
    constraints: { locked: {} },
  };
}

export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo: number, hi: number) => lo + (hi - lo) * next(),
    int: (lo: number, hi: number) => lo + Math.floor((hi - lo + 1) * next()),
    pick: <T>(xs: T[]) => xs[Math.floor(next() * xs.length)] as T,
  };
}

export const close = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;
export const closeV = (p: Vec2, q: Vec2, tol = 1e-9) =>
  close(p[0], q[0], tol) && close(p[1], q[1], tol);
