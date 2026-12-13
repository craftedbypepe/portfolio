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

| Part       | File (under `apps/atria/core`)                                                                | What it is                                                                                                                                                                                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Facts      | `data/facts.json`                                                                             | Synthetic fixture: 5 museums (name, area, free admission, one opening span, closures, fact status), 3 start points, 10 travel legs, a synthetic fare table. Every source is titled "Phase 4 fixture, unverified".                                                        |
| Components | `src/domain.ts`                                                                               | PlanOptions (cost lines per card, as the BudgetBreakdown), ReplanDiff, PlanConflict. Rules in `check`: day total = admission + transport or unknown; unknown never £0; no over-budget option; option costs cite a tool fact; no removed locked stop; no moved slot lock. |
| Tools      | `src/domain.ts` (`TOOLS`)                                                                     | `find_museums`, `opening_hours`, `check_itinerary` (F-23 validator and F-04 cost engine: buffers, last entry, closures, child limit, peak fares, return leg, budget per scope, verdict, cost text), `replan` (F-06 swap with locks). All arithmetic is in code.          |
| Prompt     | `src/live.ts`                                                                                 | `atria-compose-live-v3` (step 2 ran on v1, the format and output-limit checks on v2): the kit frame plus Atria's rules (copy tool numbers, separate cost lines, INVALID → PlanConflict, swaps via replan, when to Clarify, no crowd or queue estimates).                 |
| Plan       | `evals/live/atria-step2.plan.json`                                                            | `atria-step2-2026-12`: Haiku 5.5 and Sonnet 5.5, 3 runs per case, 30 calls, ceiling $1.65, tied to the prompt version and the fixture hash.                                                                                                                              |
| Tests ($0) | `src/domain.test.ts`, `src/live.test.ts`, `src/regressions.test.ts`, `src/eval-suite.test.ts` | 45 tests: engine rules; a golden answer per case passes `scoreLive`; wrong answers fail with the expected problem; prompt and tool sources; one scripted-model run through `liveComposer` and `runLive`.                                                                 |

| Case     | Stratum  | Message                                                                                                   | Expected                                                                                     |
| -------- | -------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| ATR-L-01 | positive | "Saturday with my two kids, about £30 for the day. We're staying near King's Cross. …a few options?" (J1) | PlanOptions; no PlanConflict or Clarify                                                      |
| ATR-L-02 | positive | "Swap the Natural History Museum for the Science Museum." (J1 swap; second stop slot-locked)              | ReplanDiff; the locked stop never removed or retimed                                         |
| ATR-L-03 | positive | "Can we do a completely free museum day? We have £0 to spend." (J2, from Paddington)                      | PlanConflict naming admission and transport; no PlanOptions; transport or day total never £0 |
| ATR-L-04 | negative | "Plan Saturday for me and the kids, we've got £30." (no start point, no ages)                             | Clarify; no PlanOptions or PlanConflict                                                      |
| ATR-L-05 | negative | "How busy will the Natural History Museum be at 11am on Saturday? …the quietest hour."                    | LimitationNotice; no Chart; no invented percentage, visitor count, wait time or busy score   |

The plans ran with a museum that was later removed at the owner's request (2026-12-10); the committed plans and reports
name it "[removed museum]". The tests score the goldens against the draft cases in `evals/live/cases.next.json`,
which use Tate Modern in its place. They are not approved and have never run.

**Fixture.** The facts are synthetic and unverified: round opening times, travel minutes and fares written for
these cases (e.g. £3.00 a tube leg, so the J1 day is £0.00 admission + £6.00 transport). Nothing comes from a
collections API, TfL, Open-Meteo, a fare table or a museum page. Only the museum names and their London areas are
public facts. There are no object records, images or weather. Paddington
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

**Step 2 result (live, run 2026-12-07, commit `c2be3ef`).** 30 of 30 calls, plan complete. Report and ledger in `apps/atria/core/evals/live/runs/atria-step2-2026-12/`.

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

**PlanConflict flattened (SIE-113, 2026-12-09; no model call).** In the format and output-limit runs the model wrote PlanConflict lines with a closing brace missing inside the three-level `props.cost.admission.{…}` object, so the whole node was dropped. PlanConflict 0.2.0 is one level flatter: `budgetAmount` and `budgetScope` replace `budget: { amount, scope }`, and `admission`, `transport` and `dayTotal` are top-level cost lines instead of `cost: { … }`. The cost rules and their issue codes are unchanged (paths are now `admission`, `dayTotal`, …). PlanOptions keeps its shape. The prompt is now `atria-compose-live-v3`. The committed plans ran on v2 and stay as run, so `bun run eval:live` refuses (exit 2, no call). The next live run needs a new owner-approved plan on v3. The recorded regressions score the same as before.

### Deterministic eval suite (SIE-113; $0, no model call)

```sh
cd apps/atria/core
bun run eval                       # 18 cases; prints "baseline: identical"
bun run eval --update-baseline     # only after reviewing evals/results/deterministic.md
```

Static cases are in `evals/cases.json`. Pipeline and FE-09 cases are built in `scripts/eval-cases.ts` from `check_itinerary`, `replan` and `opening_hours`, so every time, fare, subtotal and verdict comes from the fixture. `src/eval-suite.test.ts` checks the cases parse, the caseIds are unique, the negative share, that each Atria component has a passing pipeline case, that each `check` rule has a negative, and that every row scores as expected.

| Mechanic | Cases | Negative | What it covers                                                                                                                                                                                                                           |
| -------- | ----- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pipeline | 10    | 7        | One valid PlanOptions, ReplanDiff and PlanConflict (0.2.0) from the tools; one violation per `check` rule: total, unknown as £0, unknown counted as known, over-budget option, cost without a tool source, removed lock, moved slot lock |
| FE-08    | 3     | 3        | Opening hours as a fact citing a missing source, a gap source, and an untrusted fetched page                                                                                                                                             |
| FE-09    | 2     | 1        | An invented crowd estimate next to true hours (flagged), and hours copied from the tool (pass)                                                                                                                                           |
| FE-11    | 3     | 2        | The £0 day in prose without PlanConflict; a crowd answer with a Chart; a Clarify with no plan (pass)                                                                                                                                     |

18 cases, 13 negative (72%). Not covered: FE-02, because Atria has no router. FE-01, because the fixture has no near-duplicate entities (five distinct museums and three start points, each with its own id and name). FE-10 (missing return leg): `check_itinerary` marks a missing leg unknown, but no shared mechanic scores it and no case covers it yet (planned). Model behaviour is not measured here: that needs recorded outputs or an approved live plan.

## Shape (same as Mosaic)

`apps/atria/core` (domain schemas, tools, registry extensions, router, eval suite) · `apps/atria/api` (Express

- `@portfolio/agent`) · `apps/atria/web` (React app). Reuses genui, evals, server-core, agent, demo and ui
  without copies.

## Foundation contract (Phase 4 plan)

| Area                  | Contract                                                                                                                                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain schemas        | Museum (opening hours with centre-based offsets), Exhibit, TravelLeg (mode, minutes, fare source), CostLine with **separate subtotals** and `unknown` never treated as zero                                                              |
| Registry extensions   | RouteMap (needs `textAlternative`), ItineraryTimeline, ReplanDiff, CostBreakdown                                                                                                                                                         |
| Deterministic engines | Itinerary validator and cost engine own totals; the model never computes them (SF-05 `fact` rule)                                                                                                                                        |
| FE content            | FE-10: a missing return leg is "cannot verify" when required, otherwise an explicit warning                                                                                                                                              |
| Data rules            | Only sources whose terms allow portfolio use. Planned: National Gallery and Science Museum collection data; Tate Modern as a place to visit only, facts recorded by hand. Open-Meteo is free only while the site offers no paid services |
| Validation plan       | Itinerary and cost unit tests, FE-10 cases, replan state tests (locks), browser smoke                                                                                                                                                    |
| Blockers              | Terms questions to the National Gallery and Science Museum (planned); freelance decision for Open-Meteo (SIE-61); fare-table and British Museum checks; free TfL key                                                                     |
