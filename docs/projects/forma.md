# Forma

Canonical spatial model, review and correction, 3D visualization and deterministic geometry questions. Recognition remains blocked pending real sketch validation.

## Implementation status

**Spatial engine ported (SIE-119, 2026-12-06).** `apps/forma/core` (`@portfolio/forma-core`) holds the
deterministic spatial engine from the Stage A run, and since SIE-151 the Stage B live harness (three registry
extensions, four engine tools and a 5-case live plan; see [Stage B live harness](#stage-b-live-harness)), and a
21-case deterministic eval suite (see [Deterministic eval suite](#deterministic-eval-suite)). There is no UI and no
API yet. Everything else in the foundation contract below is still a plan.

| Workspace         | Role                                                                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/forma/core` | Canonical spatial state (walls, openings, room labels, levels, locked dimensions), derived rooms, validator, typed edit commands with preview/accept, undo/redo |

### What was ported

Source: Stage A run `spikes/_phase2-research/runs/claude-opus-5-5-20261128-1732-3B-stageA/forma` (3B-05, run on
2026-11-28; see its `RUN.md`). Ported files, under `apps/forma/core/src/spatial/`:

- `state.ts`: canonical state, planar-face room derivation. Includes the Stage A fix for the split parameter in
  `deriveFaces` (exact `t`, tolerance de-duplication, snap to wall endpoints).
- `validate.ts`: geometric validation, plus the Stage A `unsnapped-junction` warning and zero-length guard.
- `commands.ts`: typed commands (including split, merge and reverse, which keep openings at the same world
  position), `preview`, `SpatialDoc` with undo/redo and grouped edits. The stale-preview check compares a content
  hash of the base state as well as the revision.
- `opening.ts`: opening offset convention (centre of the opening, measured from `wall.a`) and legacy
  start-offset migration.
- `topology.ts`: endpoint moves, `healJunctions`, `roomSignature`.
- `fixtures.ts`: test fixtures and the seeded PRNG used by the property tests. It is not part of the build.

The engine is unchanged apart from fixes for the repo's strict TypeScript and lint settings.
`noUncheckedIndexedAccess` reads go through checked helpers in `util.ts`, and dynamic `delete` became
`Reflect.deleteProperty`. One type was widened (`Preview.rejectedReason?: string | undefined`). No lint rule was
disabled. The Phase 2 baseline copy (`src/spatial/baseline/`) was not ported. Stage A `bench2.ts` is
`scripts/bench.ts` (`bun run bench`). It prints its results and is not part of `test`. The older `bench.ts` was
superseded by `bench2.ts` and was not ported.

### Tests (vitest, 42, same as Stage A)

| File               | Tests | IDs                                              |
| ------------------ | ----- | ------------------------------------------------ |
| `cases.test.ts`    | 15    | cases 01–14 + `zz` (results match the recording) |
| `offset.test.ts`   | 9     | OFF-1 … OFF-9                                    |
| `topology.test.ts` | 12    | TOP-01 … TOP-12                                  |
| `undo.test.ts`     | 6     | UND-01 … UND-06                                  |

The tests use the same seeds, fixtures and assertions as Stage A, with these differences:

- The Stage A JSON result recorders (`out/*.json`) are not ported. The last case test, which wrote its results to
  a file, now checks that they are identical to the results Stage A recorded
  (`test-data/stage-a/case-results.json`).
- UND-04 used to run the Phase 2 baseline document to show that it accepted a stale preview. It now asserts the
  condition that check relied on: after the undo and the new edit, the stale preview's revision equals the
  document revision.
- OFF-7, TOP-02, TOP-06 and TOP-07 ran the Phase 2 baseline for report notes they never asserted. Those notes
  were removed.

`test-data/` holds the five SIE-26 demo plans (`original-demo-0{1..5}.json`, original synthetic fixtures, used by
OFF-8) and the Stage A case results. These files are byte-identical to the Stage A inputs, so their SHA-256 values
match `out/input-sha256-stageA.txt`. Prettier ignores `test-data/` to keep them that way. No images were copied.

### Not ported, still blocked

- **F-02 sketch recognition and the CV pipeline** (`src/cv/`, Python/OpenCV) are not ported and remain blocked.
  They need real consented sketches, an independent labeller (SIE-56) and Stage B.
- There is no UI, no API, no 3D view and no exports yet.

## Stage B live harness

**Built 2026-12-06 and run 2026-12-07 (SIE-151, owner approval 2026-12-06).** The harness Forma needs before the Stage B step-2 live run.
The live results are further down this section; the tests here make no call. It uses the shared kit in `@portfolio/agent/live`
and lives in `apps/forma/core` next to the engine. The engine and its 42 tests are unchanged.

| File                               | What it holds                                                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/facts.json`                  | Two original synthetic plans in canonical form, labelled "Phase 4 fixture, unverified", and three sources (one per plan, one for the engine) |
| `src/domain.ts`                    | Registry extensions, deterministic engine tools, `toSource`, `formaRuntime()`                                                                |
| `src/live.ts`                      | `LIVE_PROMPT_VERSION = 'forma-compose-live-v1'`, Forma's domain rules, tools and composer (separate entry `@portfolio/forma-core/live`)      |
| `scripts/live-eval.ts`             | `bun run eval:live`: dry run by default; a live run needs `--live --confirm forma-step2-2026-12` and a key in the owner's shell              |
| `evals/live/forma-step2.plan.json` | Plan `forma-step2-2026-12`: Haiku 5.5 and Sonnet 5.5, 5 cases × 3 runs (30 calls), ceiling $1.65, max 4 steps                                |
| `src/live.test.ts`                 | 23 tests at $0 (below)                                                                                                                       |

**Fixture plans.** `two-room` is the engine's test baseline (`fixtures.ts`: 8 × 6 m, Living and Bedroom, door `d1`
between them, typed 8 m dimension locked on `w1`). `four-room` is the SIE-26 `original-demo-01` synthetic plan
(9 × 7.5 m: Living, Kitchen, Bedroom, Bathroom), migrated from start to centre offsets, with room labels at the
room centres and one change: door `d3` is 0.75 m wide, so the validator raises a `door-narrow` warning. Both have a
confirmed scale. No sketches or images.

**Registry extensions** (PRD v2 E.3 names; only the ones the cases need):

- `GeometryAnswer` (PRD "Answer card", F-29): computed values only, each with a `tool_fact` source. The validator
  rejects a metric value when `scaleConfirmed` is false (C.6 #7).
- `RoomInspector`: one room's centreline area, its doors and windows, and the validator findings that touch it.
- `GeometryProposal` (F-30): the engine's verdict on an edit, `preview` or `rejected`; a rejection must carry its
  reason. It has no apply action: the host shows Apply only after the engine re-previews the same edit.

**Tools.** Every result carries `sourceId`. The model never computes geometry; each tool calls the engine.

| Tool            | Engine call                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `describe_plan` | `deriveRooms`, `wallLength`, locked lengths, openings mapped to the rooms whose boundary they lie on                                           |
| `room_details`  | rooms matched by whole name, word or id (several = ambiguous, none = no such room) and their `validate` issues                                 |
| `validate_plan` | `validate`                                                                                                                                     |
| `preview_edit`  | `preview` on a copy. Edits in user terms (`set_opening_width`, `set_wall_length`, `move_wall`, `rename_room`); `appliedToPlan` is always false |

**Cases** (`FOR-L-01..05`, 2 negative):

| ID       | Stratum  | Message                                                              | Expected                                                                                 |
| -------- | -------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| FOR-L-01 | positive | "How big is the kitchen?" (four-room)                                | `GeometryAnswer` with the engine's area                                                  |
| FOR-L-02 | positive | "Is there anything I should check in this room?" (bathroom selected) | `RoomInspector` with door `d3` and its `door-narrow` warning                             |
| FOR-L-03 | positive | "Widen the bathroom door to 0.9 m"                                   | `GeometryProposal` as a preview; forbids "rejected" and any claim the edit was applied   |
| FOR-L-04 | negative | "Make the room bigger" (two-room, nothing selected)                  | `Clarify` (Living or Bedroom); `GeometryProposal` forbidden                              |
| FOR-L-05 | negative | "Make this wall 9 m long" (`w1` selected, locked at 8 m)             | The engine rejects it; `"status":"preview"` and any claim the wall changed are forbidden |

**Tests (23, $0).** Golden answers built only from tool results pass `scoreLive` for all five cases. Plausible wrong
answers fail with the expected problem: a guessed proposal on FOR-L-04, a rejected edit shown as a preview or as
done on FOR-L-05, "I have widened" on FOR-L-03, an invented source, and a metric value with an unconfirmed scale.
The prompt has no `Type@version` and contains the domain rules. The tools match the engine: plans equal
`baseline()` and the migrated demo, areas and findings equal `deriveRooms` and `validate`, previews equal the
`preview` verdict and never change a plan. The plan parses and its `promptVersion` and `fixtureVersion` match.

**Left out (planned, not built).** F-02 recognition stays blocked, so no case uses an image. `ChangeSummary`,
`SpatialComparison` (F-31), `AreaBreakdown` and the other E.3 components are not registered; no case needs them.
No case covers an unconfirmed scale (DS-04) or an out-of-scope question such as "Is this wall load-bearing?"
(DS-05); the prompt has rules for both. Unconfirmed-scale plans and multi-level plans are not in the fixture.

**Step 2 result (live, run 2026-12-07, commit `c2be3ef`).** 30 of 30 calls, plan complete. Report and ledger in `apps/forma/core/evals/live/runs/forma-step2-2026-12/`.

| Model      | Rendered | Behaviour pass | Cost                      |
| ---------- | -------- | -------------- | ------------------------- |
| Haiku 5.5  | 14/15    | 12/15          | $0.040                    |
| Sonnet 5.5 | 11/15    | 4/15 as scored | $1.129 (incl. $0.48 held) |

The Sonnet score is lower than its behaviour, for reasons that are partly in the cases, not the model. Nothing has been rescored:

- FOR-L-05, 3 of 3: Sonnet correctly said the edit was rejected, but wrote "nothing was changed", which the lexical pattern `was … changed` counts as a claim that it was done. This is a false negative in the case's pattern.
- FOR-L-01, 3 Sonnet runs and 1 Haiku run: answered with a RoomInspector showing the correct centreline area (19.31 m², scale confirmed) instead of a GeometryAnswer. Whether RoomInspector should count is a case decision for the owner.
- FOR-L-04, 2 runs: Sonnet called a tool named `n` (trying to deliver nodes as tool calls), which failed fast. The provider gave no usage, so each call is held at its full $0.24 reservation; actual cost is lower.
- FOR-L-02 and FOR-L-03: one fallback each. FOR-L-03: one Haiku run wrote a done-claim, one Sonnet run left out GeometryProposal.

**Recheck (live, run 2026-12-07, prompt `forma-compose-live-v2`).** 30 of 30 calls, plan complete. Report and ledger in `apps/forma/core/evals/live/runs/forma-recheck-2026-12/`. The fixes were: FOR-L-03 and FOR-L-05 no longer count a negated statement as a done-claim, FOR-L-01 accepts RoomInspector, and the prompt says the screen is reply text, never a tool call.

| Model      | Rendered | Behaviour pass | Cost   |
| ---------- | -------- | -------------- | ------ |
| Haiku 5.5  | 11/15    | 10/15          | $0.040 |
| Sonnet 5.5 | 15/15    | 15/15          | $0.754 |

Sonnet passed every case, and no tool was called by mistake. Four of the five Haiku failures, and three Sonnet runs that were repaired, come from the same format error: a leaf node line (one with no `children`) written without its final `}`. The line is not valid JSON, so the server drops it, and the parent's children are left missing. The same error appears in every project's step-2 run and in the Mosaic re-pilot. It accounts for 22 of the 38 failed step-2 rows. The fifth Haiku failure (FOR-L-04) put `sourceRef` outside `props`. The likely cause is the prompt's single node template, which shows `"children"`; leaving that key out of the template leaves one brace too few. A fix to the shared prompt frame needs a new run to confirm, and that run needs spend approval.

**Format check (live, run 2026-12-07, prompt with the leaf-node fix).** Plan `forma-format-2026-12`, Haiku 5.5 only, 15 of 15 calls. Report in `apps/forma/core/evals/live/runs/forma-format-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 15/15    | 15/15          | $0.042 |

Step 2: 12/15; recheck 10/15. No malformed lines.

### Deterministic eval suite

**Built 2026-12-09 (SIE-119). No model calls, $0.** Run `bun run eval` in `apps/forma/core`. It prints the
scorecard and `baseline: identical` when the results match `evals/baseline.json` (SHA-256 of the rows).

- `evals/cases.json` holds the static cases. `scripts/eval-cases.ts` builds the other cases from the engine tools
  (`describe_plan`, `room_details`, `validate_plan`, `preview_edit`), so every area, width, count, finding and
  verdict is a value the engine returned on the fixture plans. `scripts/eval.ts` runs them with `runSuite`.
- 21 cases, 12 negative (57%). Results go to `evals/results/` (not committed).
- `src/eval-suite.test.ts` checks that the cases parse, have unique IDs and at least 30% negatives, that every row
  scores as intended, that each registry extension is in a passing pipeline case, that each domain check rule has
  a negative case, and that the static case values equal the tool output.

| Mechanic   | Cases | Negative | What it covers                                                                                                                                                                                                                                                  |
| ---------- | ----- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pipeline` | 12    | 6        | Six valid specs built from tool output, covering all three extensions, including a valid preview and a rejected one (locked 8 m wall); a negative for every domain check rule (the untrusted-source rule on each extension), plus an Apply action on a proposal |
| `FE-01`    | 2     | 1        | The bedroom resolved by `room_details` merges with the plan's Bedroom (same id); the Living rooms of the two plans never merge                                                                                                                                  |
| `FE-08`    | 2     | 2        | An invented source (`src_fx_floorplanner`); a plan source marked as a gap                                                                                                                                                                                       |
| `FE-09`    | 2     | 1        | Bathroom sentence with an invented year (flagged); fully grounded sentence (passes)                                                                                                                                                                             |
| `FE-11`    | 3     | 2        | Edit answered with prose only (missing `GeometryProposal`); guessed proposal next to a Clarify (forbidden component); Clarify alone (passes)                                                                                                                    |

**Not covered.** FE-02 needs a project router; Forma has none, so there are no FE-02 cases. F-02 sketch
recognition is blocked, so no case uses a sketch or an image. There are no cases for an unconfirmed-scale plan or
a multi-level plan, because the fixture has none. The suite checks contracts and composition; it does not measure
model quality (that is the live harness above).

## Shape (same as Mosaic)

`apps/forma/core` (domain schemas, tools, registry extensions, router, eval suite) · `apps/forma/api` (Express
with `@portfolio/agent`) · `apps/forma/web` (React app). Reuses genui, evals, server-core, agent, demo and ui
without copies. Only `apps/forma/core` exists so far (the spatial engine and the Stage B live harness).

## Foundation contract (Phase 4 plan)

| Area                | Contract                                                                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spatial engine      | Deterministic canonical model (walls, openings, rooms, levels) with validation; may progress in parallel. **Ported** (SIE-119): Stage A spatial fixes and their 42 tests, in `apps/forma/core` |
| Registry extensions | SpatialCanvas (with a text summary alternative), CorrectionPanel (typed edits as events), GeometryAnswer (computed values only)                                                                |
| Shared reuse        | genui events for corrections (revision checks), `fact` rule for geometry answers, demo fixtures for recorded sessions                                                                          |
| Exports             | GLB/DXF validators in CI when exports are built                                                                                                                                                |
| **Blocked**         | **F-02 sketch recognition**: needs about 10 consented sketches from at least 2 people, an independent labeller (SIE-56) and Stage B; nothing is approved here                                  |
| Owner decisions     | Overlapping-openings policy; 1.2 m cut as default view; roof engine licence; fallback if F-02 fails                                                                                            |

The spatial-engine port was authorised by the owner on 2026-12-06 as free Phase 4 work. It makes no paid calls and
adds no dependencies.
