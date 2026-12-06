// Stage A 3B-05 · undo/redo gap-filling tests (Agent B, Claude Opus 5.5).
// Reuses the 14 Phase 2 edit cases (cases.test.ts, unchanged). Each test here fills a named gap; see `gap`.
// Ported to vitest (SIE-119): same seeds and assertions, except UND-04 (see there): the Phase 2 baseline copy is
// not ported, so its revision-only stale check is asserted as a predicate instead of by running the old class.
import { describe, expect, it } from 'vitest';
import { type SpatialState, stableStringify, clone } from './state.js';
import { validate } from './validate.js';
import { preview, SpatialDoc, type Changeset, type Proposal } from './commands.js';
import { openingWorld } from './opening.js';
import { removeKey } from './util.js';
import { P, baseline, rng } from './fixtures.js';

const H = (s: SpatialState) => stableStringify(s);
/** `property` and `gap` document the row (they were the Stage A report text); `detail` is the failure message. */
function row(
  id: string,
  property: string,
  _gap: string,
  pass: boolean,
  detail: string,
  _trials = 1,
) {
  expect(pass, `${id}: ${property} — ${detail}`).toBe(true);
}
function replay(base: SpatialState, log: readonly Changeset[]): SpatialState {
  const s = clone(base);
  for (const cs of log) {
    for (const ch of cs.changes) {
      const c = s[ch.coll] as Record<string, unknown>;
      if (ch.after === null) removeKey(c, ch.id);
      else c[ch.id] = clone(ch.after);
    }
    s.revision = cs.toRevision;
  }
  return s;
}
const pool: Proposal[] = [
  P('mvR', [{ op: 'moveWall', id: 'w5', delta: [0.25, 0] }]),
  P('mvL', [{ op: 'moveWall', id: 'w5', delta: [-0.25, 0] }]),
  P('door', [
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
  P('ren', [{ op: 'renameRoom', labelId: 'bed', name: 'Study' }]),
  P('ren2', [{ op: 'renameRoom', labelId: 'living', name: 'Lounge' }]),
  P('split4', [{ op: 'splitWall', id: 'w4', at: 2, newId: 'w4b' }]),
  P('rev2', [{ op: 'reverseWall', id: 'w2' }]),
  P('widen', [{ op: 'updateOpening', id: 'win', patch: { width: 1.6 } }]),
  P('stretch', [{ op: 'setWallEnd', id: 'w2', end: 'a', to: [8, -0.0] }]),
];

describe('Stage A undo/redo (UND)', () => {
  // 300 sessions with a replay after every step: about 2 s locally and just over 5 s on CI runners.
  it(
    'UND-01 command-log invariants under random accept/undo/redo (property)',
    { timeout: 30_000 },
    () => {
      const r = rng(4242);
      const N = 300;
      const base = baseline();
      const h0 = H(base);
      let bad = 0;
      let steps = 0;
      const notes: string[] = [];
      for (let run = 0; run < N; run++) {
        const doc = new SpatialDoc(base);
        for (let k = 0; k < 12; k++) {
          const x = r.next();
          if (x < 0.5) {
            const pv = preview(doc.state, r.pick(pool));
            if (pv.ok) doc.accept(pv);
          } else if (x < 0.8) doc.undo();
          else doc.redo();
          steps++;
          const inv1 = H(replay(base, doc.log())) === H(doc.state); // state == replay(baseline, log)
          const inv2 = doc.state.revision === doc.depth; // linear revision == log depth
          const inv3 = validate(doc.state).every((i) => i.severity !== 'error'); // no committed state has errors
          if (!(inv1 && inv2 && inv3)) {
            bad++;
            if (notes.length < 2)
              notes.push(`run ${run} step ${k}: replay=${inv1} rev=${inv2} valid=${inv3}`);
          }
        }
        while (doc.canUndo) doc.undo();
        if (H(doc.state) !== h0) bad++; // undo all == baseline
      }
      row(
        'UND-01',
        'after every step of 300 random 12-step sessions: state = replay(baseline, log); revision = log depth; no committed state has validation errors; undo-all returns the exact baseline',
        'case 11 covers one fixed 3-edit sequence; this checks the invariants for arbitrary interleavings, including split and reverse edits',
        bad === 0,
        `${bad} violations in ${steps} steps ${notes.join(' | ')}`,
        steps,
      );
    },
  );

  it('UND-02 redo is invalidated by a new edit (state, not just the flag)', () => {
    const doc = new SpatialDoc(baseline());
    for (const p of [pool[0]!, pool[2]!, pool[3]!]) doc.accept(preview(doc.state, p));
    doc.undo();
    doc.undo();
    const hMid = H(doc.state);
    const cs = doc.accept(preview(doc.state, pool[4]!));
    const hNew = H(doc.state);
    const redo = doc.redo();
    const unchanged = H(doc.state) === hNew;
    const noGhost = !doc.state.openings.d2 && doc.state.labels.bed!.name === 'Bedroom';
    const u = doc.undo();
    const backToMid = H(doc.state) === hMid;
    row(
      'UND-02',
      'after undo×2 and a new edit: redo() returns null and changes nothing, discarded edits (door d2, rename) never reappear, and the next undo removes the new edit',
      'case 11 asserts only canRedo === false',
      redo === null && unchanged && noGhost && u === cs && backToMid,
      `redo=${redo} unchanged=${unchanged} noGhost=${noGhost} undoReturnsNew=${u === cs} backToMid=${backToMid}`,
    );
  });

  it('UND-03 grouped edits are one undo step', () => {
    const base = baseline();
    const h0 = H(base);
    // a drag gesture = 10 live previews committed in one group
    const doc = new SpatialDoc(base);
    doc.beginGroup('drag w5');
    for (let i = 0; i < 10; i++)
      doc.accept(preview(doc.state, P(`d${i}`, [{ op: 'moveWall', id: 'w5', delta: [0.1, 0] }])));
    const cs = doc.endGroup();
    const hEnd = H(doc.state);
    const oneStep = doc.depth === 1 && cs!.changes.length >= 1 && doc.state.revision === 1;
    doc.undo();
    const undoBase = H(doc.state) === h0;
    doc.redo();
    const redoEnd = H(doc.state) === hEnd;
    // net no-op group leaves no undo entry
    // an empty group (gesture started, nothing committed) leaves no entry; a there-and-back drag still records ONE
    // entry because provenance changes (detected -> proposal), which is intended for F-28
    const d2 = new SpatialDoc(base);
    d2.beginGroup('empty');
    const empty = d2.endGroup();
    const d2b = new SpatialDoc(base);
    d2b.beginGroup('back');
    d2b.accept(preview(d2b.state, pool[0]!));
    d2b.accept(preview(d2b.state, pool[1]!));
    const back = d2b.endGroup();
    const geomSame =
      JSON.stringify(d2b.state.walls.w5!.a) === JSON.stringify(base.walls.w5!.a) &&
      back!.changes.length === 1 &&
      (back!.changes[0]!.after as { prov: { source: string } }).prov.source === 'proposal';
    const noopOk =
      empty === null && d2.depth === 0 && H(d2.state) === h0 && geomSame && d2b.depth === 1;
    // aborted group rolls back everything inside it
    const d3 = new SpatialDoc(base);
    d3.accept(preview(d3.state, pool[3]!));
    const hBefore = H(d3.state);
    d3.beginGroup('abort');
    d3.accept(preview(d3.state, pool[0]!));
    d3.accept(preview(d3.state, pool[2]!));
    d3.abortGroup();
    const abortOk = H(d3.state) === hBefore && d3.depth === 1;
    let blocked = false;
    const d4 = new SpatialDoc(base);
    d4.beginGroup('g');
    try {
      d4.undo();
    } catch {
      blocked = true;
    }
    // mid-group preview is stale after endGroup (revision collapses)
    const d5 = new SpatialDoc(base);
    d5.beginGroup('g');
    d5.accept(preview(d5.state, pool[0]!));
    const midPv = preview(d5.state, pool[3]!);
    d5.accept(preview(d5.state, pool[0]!));
    d5.endGroup();
    let staleRejected = false;
    try {
      d5.accept(midPv);
    } catch {
      staleRejected = true;
    }
    row(
      'UND-03',
      'a 10-step drag committed in a group is one undo step (undo → exact baseline, redo → exact end); an empty group leaves no entry and a there-and-back drag leaves one provenance-only entry; abortGroup rolls back all its steps; undo inside an open group is refused; a preview taken mid-group is stale afterwards',
      'not covered: the Phase 2 doc had no grouping, so a drag or an AI proposal split into several accepts would need several undos',
      oneStep && undoBase && redoEnd && noopOk && abortOk && blocked && staleRejected,
      `oneStep=${oneStep} undo=${undoBase} redo=${redoEnd} noop=${noopOk} abort=${abortOk} undoBlocked=${blocked} midGroupStale=${staleRejected}`,
    );
  });

  it('UND-04 stale preview after undo + different edit (ABA revision reuse)', () => {
    // Stage A ran this scenario on both SpatialDoc and the Phase 2 baseline doc and asserted the baseline ACCEPTED the
    // stale preview. The baseline accepted iff the preview's revision equalled the doc revision (its only check), so
    // that is asserted here as `revisionOnlyAccepts`.
    const run = () => {
      const doc = new SpatialDoc(baseline());
      doc.accept(
        preview(doc.state, P('A', [{ op: 'renameRoom', labelId: 'bed', name: 'Office' }])),
      ); // rev 1, state A
      const stale = preview(doc.state, P('X', [{ op: 'moveWall', id: 'w5', delta: [0.5, 0] }])); // previewed on A
      doc.undo(); // rev 0
      doc.accept(
        preview(
          doc.state,
          P('B', [
            {
              op: 'addOpening',
              opening: {
                id: 'd9',
                wallId: 'w3',
                kind: 'door',
                offset: 6,
                width: 0.9,
                height: 2.1,
                sill: 0,
              },
            },
          ]),
        ),
      ); // rev 1 again, state B
      const revisionOnlyAccepts = stale.ok && stale.candidate?.revision === doc.state.revision;
      let accepted = true;
      try {
        doc.accept(stale);
      } catch {
        accepted = false;
      }
      return {
        accepted,
        revisionOnlyAccepts,
        nameAfter: doc.state.labels.bed?.name,
        hasD9: !!doc.state.openings.d9,
      };
    };
    const now = run();
    row(
      'UND-04',
      'a preview computed on state A (rev 1) is refused after undo + a different edit B that reuses rev 1; Stage A compares a content hash of the base state',
      'case 13 only covers a forward revision change; revision numbers repeat after undo, so the Phase 2 check accepted the stale preview',
      !now.accepted && now.revisionOnlyAccepts,
      `Stage A: accepted=${now.accepted}; Phase 2 revision-only check: accepted=${now.revisionOnlyAccepts} (an entity patch computed against A was applied on top of B) — BUG in baseline, fixed`,
    );
  });

  it('UND-05 undo/redo across a wall split that carries openings', () => {
    const base = baseline();
    const h0 = H(base);
    const doc = new SpatialDoc(base);
    const worldD1 = openingWorld(base.openings.d1!, base.walls.w5!);
    const cs = doc.accept(
      preview(doc.state, P('split', [{ op: 'splitWall', id: 'w5', at: 2, newId: 'w5b' }])),
    );
    const afterSplit = H(doc.state);
    const d1 = doc.state.openings.d1!;
    const moved = d1.wallId === 'w5b' && Math.abs(d1.offset - 1) < 1e-12;
    const w = openingWorld(d1, doc.state.walls.w5b!);
    const sameWorld = Math.hypot(w.c[0] - worldD1.c[0], w.c[1] - worldD1.c[1]) < 1e-12;
    doc.accept(
      preview(doc.state, P('widen', [{ op: 'updateOpening', id: 'd1', patch: { width: 1.0 } }])),
    );
    doc.undo();
    doc.undo();
    const exact =
      H(doc.state) === h0 &&
      doc.state.openings.d1!.wallId === 'w5' &&
      doc.state.openings.d1!.offset === 3 &&
      !doc.state.walls.w5b;
    doc.redo();
    const redoExact = H(doc.state) === afterSplit;
    const changedColl = cs.changes
      .map((c) => `${c.coll}/${c.id}`)
      .sort()
      .join(',');
    const lockedSplit = preview(base, P('s', [{ op: 'splitWall', id: 'w1', at: 4, newId: 'w1b' }]));
    const through = preview(base, P('s', [{ op: 'splitWall', id: 'w5', at: 3, newId: 'w5b' }]));
    row(
      'UND-05',
      'split w5 at 2 m moves door d1 to the new part (offset 3 → 1, same world point); undo of split+edit restores the original wall, host and offset exactly; redo re-creates the same ids; splitting a wall with a locked dimension or through a door is refused',
      'not covered: Phase 2 had no split command; the PRD split-wall model makes it the riskiest inverse patch (one wall becomes two, openings change host)',
      moved && sameWorld && exact && redoExact && !lockedSplit.ok && !through.ok,
      `changes=${changedColl}; moved=${moved} sameWorld=${sameWorld} undoExact=${exact} redoExact=${redoExact}; locked: ${lockedSplit.rejectedReason}; through door: ${through.rejectedReason}`,
    );
  });

  it('UND-06 undo of a cascading delete restores the cascaded openings', () => {
    const base = baseline();
    const doc = new SpatialDoc(base);
    doc.accept(preview(doc.state, P('del', [{ op: 'deleteWall', id: 'w5' }])));
    const gone = !doc.state.openings.d1;
    doc.undo();
    row(
      'UND-06',
      'deleting wall w5 cascades door d1; undo restores both exactly',
      'case 09 checks the cascade but never undoes it; cascades are where inverse patches usually lose entities',
      gone && H(doc.state) === H(base),
      `cascaded=${gone} restored=${H(doc.state) === H(base)}`,
    );
  });
});
