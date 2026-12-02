# Atria

London museum discovery, validated itineraries and object tours across the approved 12-museum catalog.

## Implementation status

Planned. Nothing is scaffolded for this project yet. The foundation contract below is the Phase 4 plan: it says
how the project plugs into the shared packages (see [architecture](../portfolio-architecture.md)). It is not
evidence of implementation.

## Shape (same as Mosaic)

`apps/atria/core` (domain schemas, tools, registry extensions, router, eval suite) · `apps/atria/api` (Express

- `@portfolio/agent`) · `apps/atria/web` (React app). Reuses genui, evals, server-core, agent, demo and ui
  without copies.

## Foundation contract (Phase 4 plan)

| Area                  | Contract                                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain schemas        | Museum (opening hours with centre-based offsets), Exhibit, TravelLeg (mode, minutes, fare source), CostLine with **separate subtotals** and `unknown` never treated as zero |
| Registry extensions   | RouteMap (needs `textAlternative`), ItineraryTimeline, ReplanDiff, CostBreakdown                                                                                            |
| Deterministic engines | Itinerary validator and cost engine own totals; the model never computes them (SF-05 `fact` rule)                                                                           |
| FE content            | FE-10: a missing return leg is "cannot verify" when required, otherwise an explicit warning                                                                                 |
| Data rules            | [removed museum] data is non-commercial and cached for 4 weeks at most (fixtures must expire accordingly); Open-Meteo eligibility                                                        |
| Validation plan       | Itinerary and cost unit tests, FE-10 cases, replan state tests (locks), browser smoke                                                                                       |
| Blockers              | G1 commercial use ([removed museum], Open-Meteo); [removed museum] cache refresh or delete by 2026-12-24 (SIE-61); fare-table and British Museum checks; free TfL key                                 |
