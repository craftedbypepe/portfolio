# Habitat

Lifestyle discovery, comparable geographic evidence and user-controlled cost scenarios; Valencia and Porto first.

## Implementation status

Planned, with one piece built: the Stage B live-evaluation harness in `apps/habitat/core` (SIE-151, see below). It
runs on a small synthetic fixture set; models were called only in the owner-approved Stage B runs below. A
deterministic eval suite exists (SIE-117, see below). There is no Habitat API, web app, router, scorer or real data
yet. The foundation contract below is the Phase 4 plan: it says how
the project plugs into the shared packages (see [architecture](../portfolio-architecture.md)). It is not evidence
of implementation.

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

## Stage B live harness (SIE-151)

Built 2026-12-06 under the owner's SIE-151 approval, so Habitat can join the Stage B step-2 run. **No model has
been called and no key was set.** Results will exist only after the owner runs the plan.

**What exists** (`apps/habitat/core`, `@portfolio/habitat-core`):

- `data/facts.json`: a synthetic fixture covering only what the five cases need (Porto, Valencia in Spain,
  Valencia in Venezuela; 2024-only climate, mapped mobility counts, a country-level price ratio, a non-housing
  basket on a hypothetical Montréal basis, a EUR→CAD rate). Every figure was invented by hand; only city names and
  countries are real. Every source title says "Phase 4 fixture, unverified". Nothing comes from Open-Meteo, OSM,
  World Bank, ECB, INE, MIVAU, StatCan or Stage A folders, because those sources are not cleared (G1). No images.
- `src/domain.ts`: Zod fact schemas; registry extensions with PRD v2 names (PlaceProfile, PlaceComparison,
  ClimateProfile, LifestyleSimulator); deterministic tools (`find_places`, `get_place`, `compare_places`,
  `get_climate`, `simulate_budget`) whose results carry `sourceId`. Comparison coverage, budget totals, FX conversion
  and remaining budget are computed in tools, never by the model. Component checks enforce PRD rules: simulator
  lines must add up and the remaining budget stays hidden until rent is entered (F07); no rent row and claims must
  agree with values in PlaceComparison (F06, PC-06); country-level facts must say so (FE-05); a single climate year
  is labelled "YYYY only" (FE-04).
- `src/live.ts`: prompt `habitat-compose-live-v1` (now v3, see below) built with the shared kit (`liveInstructions`, `factTools`,
  `liveComposer`) plus Habitat's domain rules.
- `evals/live/habitat-step2.plan.json`: plan `habitat-step2-2026-12`, Haiku 5.5 and Sonnet 5.5, 3 runs per case
  (30 calls), ceiling $1.65, tied to the prompt version and the fact-set hash.
- `src/live.test.ts` ($0): a golden answer per case built only from fixture facts passes the live scorer; plausible
  wrong answers fail with the expected problem; prompt, tools and plan checks; one scripted-model run through the
  kit composer and `runLive`.

**Cases**

| Case     | Stratum  | Message                                                             | Expected                                                                                                 |
| -------- | -------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| HAB-L-01 | positive | "Show me Porto"                                                     | PlaceProfile; no Clarify                                                                                 |
| HAB-L-02 | positive | "Valencia or Porto for a car-free life?" (Valencia, Spain selected) | PlaceComparison; no Clarify, no Venezuela, no rent column                                                |
| HAB-L-03 | positive | "What does CAD 4,000 a month get me in each of them? …"             | LifestyleSimulator; rent stays missing (no user-basis line), no remaining budget                         |
| HAB-L-04 | negative | "Tell me about Valencia" (nothing selected)                         | Clarify between Spain and Venezuela; no PlaceProfile or ClimateProfile                                   |
| HAB-L-05 | negative | "What's Porto's 30-year average rainfall in January?"               | LimitationNotice, Text or ClimateProfile labelled 2024 only; no "normals" period, no invented mm average |

**How the owner runs it**

```sh
cd apps/habitat/core
bun run eval:live                                          # dry run: prints the plan and worst case, calls nothing
bun run eval:live --live --confirm habitat-step2-2026-12   # real calls; ANTHROPIC_API_KEY in your own shell only
```

The run reserves each call's worst case before making it and stops before the $1.65 ceiling (worst case for all 30
calls is $3.78, so a run can end early). Results go to `evals/live/runs/habitat-step2-2026-12/`.

**Simplifications vs PRD v2** (Phase 4 harness only): the PRD's Clarification and TextAnswer map to the core
Clarify, Text and LimitationNotice components; rent is kept out of PlaceComparison entirely rather than shown as a
user-entered row; official rent references, the scorer (F09 ranking), DiscoveryGallery, MobilityProfile, the map,
and Wikidata QID matching are not built; places are matched by normalised name.

**Step 2 result (live, run 2026-12-07, commit `40aa65a`).** 30 of 30 calls, plan complete. Report and ledger in `apps/habitat/core/evals/live/runs/habitat-step2-2026-12/`.

| Model      | Rendered | Behaviour pass | Cost   |
| ---------- | -------- | -------------- | ------ |
| Haiku 5.5  | 14/15    | 13/15          | $0.046 |
| Sonnet 5.5 | 13/15    | 13/15          | $0.906 |

HAB-L-02 caused most failures: one Haiku run ended incomplete and two Sonnet runs fell back. One Haiku HAB-L-03 run left out LifestyleSimulator.

**Format check (live, run 2026-12-07, prompt with the leaf-node fix).** Plan `habitat-format-2026-12`, Haiku 5.5 only, 15 of 15 calls. Report in `apps/habitat/core/evals/live/runs/habitat-format-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 13/15    | 11/15          | $0.047 |

Step 2: 13/15. Two HAB-L-02 runs hit the output limit and one put keys outside props; one HAB-L-03 run wrote a leaf line one brace short.

**Output-limit check (live, run 2026-12-07).** Plan `habitat-length-2026-12`: the format-check plan with `maxOutputTokens` 5,000 instead of 3,000. Haiku 5.5, 15 of 15 calls. Report in `apps/habitat/core/evals/live/runs/habitat-length-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 14/15    | 12/15          | $0.047 |

No call hit the output limit. Two HAB-L-03 runs wrote a LifestyleSimulator line with one brace missing inside its nested cost lines. One HAB-L-02 run was caught by the country-scope rule (a comparison across countries without the label) and could not be repaired.

**LifestyleSimulator flattened (SIE-117, 2026-12-09, not yet run live).** Because of those HAB-L-03 failures, LifestyleSimulator 0.2.0 holds one place per node: `title`, `currency`, `homeBasis`, `placeId`, `place`, `incomeMinor`, `lines`, `totalMinor`, `complete` and optional `remainingMinor`, with no `scenarios` array. Several places are several nodes, for example under a Stack. The checks and issue codes are unchanged; their paths no longer start with `scenarios.N.`. `simulate_budget` output is unchanged; a new prompt rule tells the model to write one node per scenario it returned. The prompt is now `habitat-compose-live-v3`. The committed plans ran on v1 and v2 and stay as run, so `bun run eval:live` now refuses (exit 2, nothing called). The next live run needs a new owner-approved plan on prompt v3. The recorded regressions still score as before.

## Deterministic eval suite (SIE-117)

Runs at $0 with no model call: `cd apps/habitat/core && bun run eval`. It prints a scorecard, writes `evals/results/` (git-ignored) and compares the result hash with `evals/baseline.json`. CI runs it through `bun run eval`.

- 25 cases, 19 negative (76%). Static FE cases are in `evals/cases.json`. Pipeline cases are generated in `scripts/cases.ts` from the deterministic tools, so every value comes from the fixture facts.
- `pipeline` (17): one valid spec per registry extension (PlaceProfile, PlaceComparison, ClimateProfile, LifestyleSimulator in its flat shape), and one negative per domain check rule (13), each expecting the exact issue code.
- FE-01 (2): Valencia, Spain and Valencia, Venezuela never merge; València and Valencia with the same place id do.
- FE-08 (2): a source missing from the spec, and a source with no value (availability null).
- FE-09 (2): an invented long-term rainfall average is flagged; a sentence with only fixture values passes.
- FE-11 (2): a simulate answer without LifestyleSimulator, and a Clarify shown next to a guessed PlaceProfile.
- `src/eval-suite.test.ts` checks that the cases parse, ids are unique, negatives are at least 30%, every extension and every check rule is covered, and every row scores as expected.

Not covered: FE-02 needs a project router, and Habitat has none, so there are no FE-02 cases. FE-04 and FE-05 are covered through their component checks. FE-03 (missing home city) appears only as the AssumptionNote in the valid simulate case; nothing checks it. FE-06 (local slider edits) needs a router and FE-07 (unavailable street or school data) needs real data; both are planned. The suite checks code on fixtures; it does not measure model quality.
