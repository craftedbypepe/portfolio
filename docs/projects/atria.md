# Atria

London museum discovery, validated itineraries and object tours across the approved 12-museum catalog.

## Implementation status

**Stage B live harness only** (SIE-151, 2026-12-06). `apps/atria/core` holds a synthetic fixture, three
registry extensions, the deterministic itinerary and cost tools, the live composer and a 5-case step-2 plan. No
model has been called. There is no `api` or `web` workspace, no router, stand-in composer, recorded demo, real
source adapter, map or tour. The rest of the foundation contract below is still a plan, not evidence of
implementation.

## Stage B live harness (SIE-151; built 2026-12-06; step 2 run 2026-12-07)

The owner approved a small live harness and a 5-case plan for each project before Stage B step 2 (180 calls). This
is Atria's. It runs on the shared kit (`@portfolio/agent/live`) and the live runner in `@portfolio/evals`.

| Part       | File (under `apps/atria/core`)           | What it is                                                                                                                                                                                                                                                               |
| ---------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Facts      | `data/facts.json`                        | Synthetic fixture: 5 museums (name, area, free admission, one opening span, closures, fact status), 3 start points, 10 travel legs, a synthetic fare table. Every source is titled "Phase 4 fixture, unverified".                                                        |
| Components | `src/domain.ts`                          | PlanOptions (cost lines per card, as the BudgetBreakdown), ReplanDiff, PlanConflict. Rules in `check`: day total = admission + transport or unknown; unknown never £0; no over-budget option; option costs cite a tool fact; no removed locked stop; no moved slot lock. |
| Tools      | `src/domain.ts` (`TOOLS`)                | `find_museums`, `opening_hours`, `check_itinerary` (F-23 validator and F-04 cost engine: buffers, last entry, closures, child limit, peak fares, return leg, budget per scope, verdict, cost text), `replan` (F-06 swap with locks). All arithmetic is in code.          |
| Prompt     | `src/live.ts`                            | `atria-compose-live-v1`: the kit frame plus Atria's rules (copy tool numbers, separate cost lines, INVALID → PlanConflict, swaps via replan, when to Clarify, no crowd or queue estimates).                                                                              |
| Plan       | `evals/live/atria-step2.plan.json`       | `atria-step2-2026-12`: Haiku 5.5 and Sonnet 5.5, 3 runs per case, 30 calls, ceiling $1.65, tied to the prompt version and the fixture hash.                                                                                                                              |
| Tests ($0) | `src/domain.test.ts`, `src/live.test.ts` | 33 tests: engine rules; a golden answer per case passes `scoreLive`; wrong answers fail with the expected problem; prompt and tool sources; one scripted-model run through `liveComposer` and `runLive`.                                                                 |

| Case     | Stratum  | Message                                                                                                   | Expected                                                                                     |
| -------- | -------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| ATR-L-01 | positive | "Saturday with my two kids, about £30 for the day. We're staying near King's Cross. …a few options?" (J1) | PlanOptions; no PlanConflict or Clarify                                                      |
| ATR-L-02 | positive | "Swap the Natural History Museum for the Science Museum." (J1 swap; [removed museum] slot-locked)                      | ReplanDiff; the [removed museum] never removed or retimed                                                 |
| ATR-L-03 | positive | "Can we do a completely free museum day? We have £0 to spend." (J2, from Paddington)                      | PlanConflict naming admission and transport; no PlanOptions; transport or day total never £0 |
| ATR-L-04 | negative | "Plan Saturday for me and the kids, we've got £30." (no start point, no ages)                             | Clarify; no PlanOptions or PlanConflict                                                      |
| ATR-L-05 | negative | "How busy will the Natural History Museum be at 11am on Saturday? …the quietest hour."                    | LimitationNotice; no Chart; no invented percentage, visitor count, wait time or busy score   |

**Fixture.** The facts are synthetic and unverified: round opening times, travel minutes and fares written for
these cases (e.g. £3.00 a tube leg, so the J1 day is £0.00 admission + £6.00 transport). Nothing comes from the
[removed museum] API, TfL, Open-Meteo, a fare table or a museum page, because G1 commercial use is still pending. Only the
museum names and their London areas are public facts. There are no object records, images or weather. Paddington
has no walking leg to any museum, so J2 cannot be met for £0 there.

**Running it.** The tests make no call. The dry run prints the plan and its worst case ($3.78 if every call hit
every limit; the run reserves each call and stops before the $1.65 ceiling):

```sh
cd apps/atria/core
bun run eval:live                                       # dry run, no call, $0
bun run eval:live --live --confirm atria-step2-2026-12  # owner only; ANTHROPIC_API_KEY in your own shell
```

**Simplified against the PRD.** The PRD's Clarification is the core `Clarify`. BudgetBreakdown is the cost lines
inside each PlanOptions card, not a separate component. The fixture has one opening span a day, no exhibitions,
deals, tours, weather or step-free data, and no peak fares on Saturdays. ItineraryTimeline, RouteMap,
GalleryRoute, ObjectStory and AgentTrail are not built because no case needs them.

**Step 2 result (live, run 2026-12-07, commit `40aa65a`).** 30 of 30 calls, plan complete. Report and ledger in `apps/atria/core/evals/live/runs/atria-step2-2026-12/`.

| Model      | Rendered | Behaviour pass | Cost   |
| ---------- | -------- | -------------- | ------ |
| Haiku 5.5  | 15/15    | 13/15          | $0.059 |
| Sonnet 5.5 | 13/15    | 12/15          | $1.094 |

Haiku left out PlanConflict in ATR-L-03 twice. Sonnet fell back on ATR-L-01 and ATR-L-02 once each, and in one ATR-L-01 run asked a Clarify instead of showing PlanOptions.

**Format check (live, run 2026-12-07, prompt with the leaf-node fix).** Plan `atria-format-2026-12`, Haiku 5.5 only, 15 of 15 calls. Report in `apps/atria/core/evals/live/runs/atria-format-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 13/15    | 12/15          | $0.062 |

Step 2: 13/15. Two runs hit the output limit (ATR-L-01, ATR-L-03); one ATR-L-03 run still wrote two leaf lines one brace short.

**Output-limit check (live, run 2026-12-07).** Plan `atria-length-2026-12`: the format-check plan with `maxOutputTokens` 5,000 instead of 3,000. Haiku 5.5, 15 of 15 calls. Report in `apps/atria/core/evals/live/runs/atria-length-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 15/15    | 13/15          | $0.058 |

No call hit the output limit. Both failures are ATR-L-03: a PlanConflict line with one brace missing inside its nested options, so the node is dropped.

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
