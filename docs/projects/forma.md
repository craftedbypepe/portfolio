# Forma

Canonical spatial model, review and correction, 3D visualization and deterministic geometry questions. Recognition remains blocked pending real sketch validation.

## Implementation status

Planned. Nothing is scaffolded for this project yet. The foundation contract below is the Phase 4 plan: it says
how the project plugs into the shared packages (see [architecture](../portfolio-architecture.md)). It is not
evidence of implementation.

## Shape (same as Mosaic)

`apps/forma/core` (domain schemas, tools, registry extensions, router, eval suite) · `apps/forma/api` (Express

- `@portfolio/agent`) · `apps/forma/web` (React app). Reuses genui, evals, server-core, agent, demo and ui
  without copies.

## Foundation contract (Phase 4 plan)

| Area                | Contract                                                                                                                                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spatial engine      | Deterministic canonical model (walls, openings, rooms, levels) with validation; may progress in parallel. Port the Stage A spatial fixes and their 41 tests (`spikes/_phase2-research/runs/…-3B-stageA/forma/src/spatial`) |
| Registry extensions | SpatialCanvas (with a text summary alternative), CorrectionPanel (typed edits as events), GeometryAnswer (computed values only)                                                                                            |
| Shared reuse        | genui events for corrections (revision checks), `fact` rule for geometry answers, demo fixtures for recorded sessions                                                                                                      |
| Exports             | GLB/DXF validators in CI when exports are built                                                                                                                                                                            |
| **Blocked**         | **F-02 sketch recognition**: needs about 10 consented sketches from at least 2 people, an independent labeller (SIE-56) and Stage B; nothing is approved here                                                              |
| Owner decisions     | Overlapping-openings policy; 1.2 m cut as default view; roof engine licence; fallback if F-02 fails                                                                                                                        |

The spatial-engine port was not started in this Phase 4 batch. Shared S1–S6 and the Mosaic harness took priority
in the approved order.
