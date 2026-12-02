# Habitat

Lifestyle discovery, comparable geographic evidence and user-controlled cost scenarios; Valencia and Porto first.

## Implementation status

Planned. Nothing is scaffolded for this project yet. The foundation contract below is the Phase 4 plan: it says
how the project plugs into the shared packages (see [architecture](../portfolio-architecture.md)). It is not
evidence of implementation.

## Shape (same as Mosaic)

`apps/habitat/core` (domain schemas, tools, registry extensions, router, eval suite) · `apps/habitat/api` (Express

- `@portfolio/agent`) · `apps/habitat/web` (React app). Reuses genui, evals, server-core, agent, demo and ui
  without copies.

## Foundation contract (Phase 4 plan)

| Area                | Contract                                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Domain schemas      | CityFact with **scope** (country / city / radius) and **period** on every source (shared `Source.scope` / `Source.period` fields exist in genui); UserScenario (user-entered rent, income) |
| Registry extensions | LifestyleSimulator (local, no agent call: FE-06), CostOfLivingBreakdown, ClimateSummary (period-labelled)                                                                                  |
| FE content          | FE-03 missing home city → clarify or assumption; FE-04 2024 climate is not 30-year normals; FE-05 country-scoped ratios; FE-07 no component for unavailable street or school data          |
| Hard rule           | Official statistics are shown separately with their limits; incompatible rent references are never presented as comparable                                                                 |
| Validation plan     | Scope and period validator tests, simulator unit tests, FE-03–07 cases, browser smoke                                                                                                      |
| Blockers            | Shortlist and taxonomy approval; Open-Meteo and hosting eligibility (G1); ODbL treatment; which Porto rent figure first                                                                    |
