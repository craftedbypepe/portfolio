# Atelier

Automotive design history, lineage, comparisons and evidence-gated proportional diagrams.

## Implementation status

Planned. Nothing is scaffolded for this project yet. The foundation contract below is the Phase 4 plan: it says
how the project plugs into the shared packages (see [architecture](../portfolio-architecture.md)). It is not
evidence of implementation.

## Shape (same as Mosaic)

`apps/atelier/core` (domain schemas, tools, registry extensions, router, eval suite) · `apps/atelier/api` (Express

- `@portfolio/agent`) · `apps/atelier/web` (React app). Reuses genui, evals, server-core, agent, demo and ui
  without copies.

## Foundation contract (Phase 4 plan)

| Area                | Contract                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain schemas      | Vehicle (model, maker, years, designer ids), DesignerRecord, LineageEdge (`documented` / `thematic`, tier), ProportionMeasure (value, unit, method, evidence id) |
| Registry extensions | VehicleProfile, LineageList (text alternative to a graph), ProportionLab (diagram from measured values only), DesignerTimeline                                   |
| Shared reuse        | Mosaic's claim and relation rules (documented needs a `tool_fact` source), FE-01 ID matching, `disputed` tone for contested attributions, rights-tier rules      |
| Hard rule           | Diagrams are **never** shown or worded as verified silhouettes (PC-06/07); a semantic rule in the ProportionLab entry rejects a "verified" label                 |
| Fixtures            | Six hero vehicles; recorded journeys via `@portfolio/demo`                                                                                                       |
| Validation plan     | Registry and claim tests, FE-01/08/09/11 cases with ≥30% negatives, browser smoke at 4 viewports                                                                 |
| Blockers            | 992 credit source read; trademark searches (G5); 650S and 4C visuals decision; corpus size (~30 or 12–15)                                                        |
