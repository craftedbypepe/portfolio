# Forma

Canonical spatial model, review and correction, 3D visualization and deterministic geometry questions. Recognition remains blocked pending real sketch validation.

## Implementation status

**Spatial engine ported (SIE-119, 2026-12-06).** `apps/forma/core` (`@portfolio/forma-core`) holds the
deterministic spatial engine from the Stage A run. There is no UI, no API, no registry extension, no eval suite and
no model call yet. Everything else in the foundation contract below is still a plan.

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

## Shape (same as Mosaic)

`apps/forma/core` (domain schemas, tools, registry extensions, router, eval suite) · `apps/forma/api` (Express
with `@portfolio/agent`) · `apps/forma/web` (React app). Reuses genui, evals, server-core, agent, demo and ui
without copies. Only the spatial engine in `apps/forma/core` exists so far.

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
