// Stage A 3B-05 · latency of validator + edit operations ONLY (local, deterministic; no detection, no model).
// Grid plans n x n rooms of 3 m, one door per interior vertical wall segment-row. Median and p95 of 30 runs after 5 warm-ups.
// Ported from Stage A bench2.ts (SIE-119). Run: bun run bench (prints JSON; writes no files). Not part of `test`.
import { type SpatialState, deriveRooms, clone } from '../src/spatial/state.js';
import { validate } from '../src/spatial/validate.js';
import { preview, SpatialDoc } from '../src/spatial/commands.js';
import { healJunctions } from '../src/spatial/topology.js';
import { P } from '../src/spatial/fixtures.js';
import { must, nth } from '../src/spatial/util.js';

const prov = { source: 'detected' as const, confidence: 1 };
function grid(n: number): SpatialState {
  const s: SpatialState = {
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
  for (let i = 0; i <= n; i++) {
    s.walls[`h${i}`] = {
      id: `h${i}`,
      a: [0, i * 3],
      b: [n * 3, i * 3],
      thickness: 0.15,
      height: 2.7,
      level: 'L0',
      prov,
    };
    s.walls[`v${i}`] = {
      id: `v${i}`,
      a: [i * 3, 0],
      b: [i * 3, n * 3],
      thickness: 0.15,
      height: 2.7,
      level: 'L0',
      prov,
    };
  }
  for (let i = 1; i < n; i++)
    for (let y = 0; y < n; y++)
      s.openings[`d${i}_${y}`] = {
        id: `d${i}_${y}`,
        wallId: `v${i}`,
        kind: 'door',
        offset: y * 3 + 1.5,
        width: 0.9,
        height: 2.1,
        sill: 0,
        prov,
      };
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++)
      s.labels[`r${x}_${y}`] = {
        id: `r${x}_${y}`,
        name: 'Room',
        at: [x * 3 + 1.5, y * 3 + 1.5],
        level: 'L0',
        prov,
      };
  return s;
}
function time(fn: () => void, N = 30, warm = 5) {
  for (let i = 0; i < warm; i++) fn();
  const t: number[] = [];
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    fn();
    t.push(performance.now() - t0);
  }
  t.sort((a, b) => a - b);
  return {
    median: +nth(t, Math.floor(N / 2)).toFixed(3),
    p95: +nth(t, Math.ceil(N * 0.95) - 1).toFixed(3),
  };
}
const rows = [];
for (const n of [3, 6, 10, 15]) {
  const s = grid(n);
  const doc = () => new SpatialDoc(s);
  const split = P('sp', [{ op: 'splitWall', id: 'v1', at: 1.0, newId: 'v1b' }]);
  const move = P('mv', [{ op: 'moveWall', id: 'v1', delta: [0.2, 0] }]);
  const merged = must(preview(s, split).candidate, 'split candidate');
  const r = {
    rooms: n * n,
    walls: Object.keys(s.walls).length,
    openings: Object.keys(s.openings).length,
    validate: time(() => validate(s)),
    deriveRooms: time(() => deriveRooms(s, 'L0')),
    preview_moveWall: time(() => preview(s, move)),
    preview_splitWall: time(() => preview(s, split)),
    preview_mergeWalls: time(() =>
      preview(merged, P('mg', [{ op: 'mergeWalls', keep: 'v1', remove: 'v1b' }])),
    ),
    preview_reverseWall: time(() => preview(s, P('rv', [{ op: 'reverseWall', id: 'v1' }]))),
    accept_incl_hash: (() => {
      const pv = preview(s, move);
      return time(() => {
        const d = doc();
        d.accept(pv);
      });
    })(),
    construct_doc_only: time(() => {
      doc();
    }),
    undo_redo_pair: (() => {
      const d = doc();
      d.accept(preview(s, move));
      return time(() => {
        d.undo();
        d.redo();
      });
    })(),
    group_10_moves: time(
      () => {
        const d = doc();
        d.beginGroup('g');
        for (let i = 0; i < 10; i++) d.accept(preview(d.state, move));
        d.endGroup();
      },
      10,
      2,
    ),
    healJunctions: time(() => healJunctions(s)),
    clone: time(() => clone(s)),
  };
  rows.push(r);
}
const env = {
  runtime: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
  arch: process.arch,
  platform: process.platform,
  date: new Date().toISOString(),
};
console.log(
  JSON.stringify(
    {
      env,
      note: 'Validator and edit operations only (ms). Detection latency is separate and not measured here.',
      rows,
    },
    null,
    2,
  ),
);
for (const r of rows)
  console.log(
    r.rooms,
    'rooms',
    Object.entries(r)
      .filter(([, v]) => typeof v === 'object')
      .map(([k, v]) => `${k}=${(v as { median: number }).median}/${(v as { p95: number }).p95}`)
      .join(' '),
  );
