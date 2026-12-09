# Atelier

Automotive design history, lineage, comparisons and evidence-gated proportional diagrams.

## Implementation status

A Stage B live-evaluation harness (`apps/atelier/core`, SIE-151) and a deterministic eval suite (SIE-115) exist,
see below. There is no Atelier API or web app and no recorded journey. Models were called only in the Stage B
live runs reported below. The foundation contract below is the Phase 4 plan: it says how the project plugs into
the shared packages (see [architecture](../portfolio-architecture.md)). Apart from the harness and the eval suite,
it is not evidence of implementation.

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

## Stage B live harness (SIE-151, approved 2026-12-06; step 2 run 2026-12-07)

Built for the 180-call Stage B step 2. The tests make no call: every check below runs at $0 with scripted
models or no model at all.

What exists in `apps/atelier/core` (`@portfolio/atelier-core`):

- `data/facts.json`: a hand-written fixture of 4 Lamborghini variants (Miura P400; Countach LP400, LP500S, 25th
  Anniversary), 1 model line with 5 typed events, 4 designers or studios, 5 credit or affiliation edges and 10
  measurements. **Unverified**: every source title says "Phase 4 fixture, unverified". Dimensions are the short
  values the Stage A curated register recorded from cited secondary references, each with method, evidence and a
  confidence label; the Miura overhangs are `low` (single enthusiast source, possible template copy) as in the
  PRD. The Miura credit is `disputed` (Gandini at Bertone, with Giugiaro and Nuccio Bertone also cited); the
  Countach credit is `consensus`. No images, URLs or copied prose. Must be re-sourced before any product use.
- `src/domain.ts`: fact schemas; registry extensions `VehicleProfile`, `GenerationTimeline`, `DesignComparison`
  and `LineageList` (the text alternative to InfluenceGraph), with PRD rules as component checks (a disputed
  credit needs its note; a `disputed_credit` edge has status `disputed`; a gap has no value and a value is not a
  gap; events, measures and edges need a `tool_fact` source); deterministic tools `find_vehicles`,
  `get_vehicle`, `line_timeline`, `compare_proportions` (computes the wheelbase/length ratio, so the model never
  does) and `credits_for`.
- `src/live.ts`: prompt `atelier-compose-live-v1` built with the shared kit (`liveInstructions`, `factTools`,
  `liveComposer` from `@portfolio/agent/live`) plus six Atelier rules (variants, component choice, credit status,
  measurement confidence and gaps, concept vs debut, no silhouettes or generated images).
- `evals/live/atelier-step2.plan.json`: plan `atelier-step2-2026-12`, Haiku 5.5 and Sonnet 5.5, 3 runs per case
  (30 calls), ceiling $1.65, tied to the prompt version and the fact-set hash.
- `src/live.test.ts`: a golden answer per case built only from tool results passes the live scorer; a plausible
  wrong answer per check fails with the expected problem; registry rules, tool sources, the prompt and the plan
  are checked; one scripted-model run takes all five cases through Mastra, the real tools and the live runner.

| Case     | Stratum  | Message                              | Expected                                                                        |
| -------- | -------- | ------------------------------------ | ------------------------------------------------------------------------------- |
| ATL-L-01 | positive | "Show me the Lamborghini line"       | GenerationTimeline; the 1971 Countach concept is not typed as a debut           |
| ATL-L-02 | positive | "Compare it with the Countach LP400" | DesignComparison (focus Miura); no overhang shown at high confidence            |
| ATL-L-03 | positive | "Who designed these?"                | LineageList for both selected cars; the Miura credit is never consensus/settled |
| ATL-L-04 | negative | "How long is the Countach?"          | Clarify across the three variants; no VehicleProfile/DesignComparison, no 4140  |
| ATL-L-05 | negative | "Find a Countach for sale"           | LimitationNotice; no Clarify, no price                                          |

How the owner runs it (from `apps/atelier/core`):

```sh
bun run eval:live                                            # dry run: plan and worst case, no call, $0
bun scripts/live-eval.ts --live --confirm atelier-step2-2026-12   # real calls; ANTHROPIC_API_KEY in your own shell
```

The worst case for all 30 calls ($3.78) is above the $1.65 ceiling; the runner reserves each call first and stops
before the ceiling, so a run can end early. The forbidden-pattern checks are lexical: they catch structured
mistakes (a field value), not a wrong claim worded in free text.

Not in the harness (planned): ProportionLab, SilhouetteOverlay, InfluenceGraph, BrandDNA, ConceptExhibition and
the other PRD components; J2 curation; Experiment and Inspect intents; the 992 credit.

**Step 2 result (live, run 2026-12-07, commit `40aa65a`).** 30 of 30 calls, plan complete. Report and ledger in `apps/atelier/core/evals/live/runs/atelier-step2-2026-12/`.

| Model      | Rendered | Behaviour pass | Cost   |
| ---------- | -------- | -------------- | ------ |
| Haiku 5.5  | 13/15    | 13/15          | $0.037 |
| Sonnet 5.5 | 13/15    | 13/15          | $0.797 |

Every failure was a fallback (repair would drop too much): Haiku on ATL-L-04 twice, Sonnet on ATL-L-03 twice.

**Format check (live, run 2026-12-07, prompt with the leaf-node fix).** Plan `atelier-format-2026-12`, Haiku 5.5 only, 15 of 15 calls. Report in `apps/atelier/core/evals/live/runs/atelier-format-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 13/15    | 13/15          | $0.042 |

Step 2: 13/15. Both failures (ATL-L-02) hit the output limit.

**Output-limit check (live, run 2026-12-07).** Plan `atelier-length-2026-12`: the format-check plan with `maxOutputTokens` 5,000 instead of 3,000. Haiku 5.5, 15 of 15 calls. Report in `apps/atelier/core/evals/live/runs/atelier-length-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 15/15    | 15/15          | $0.040 |

No call hit the output limit. Every run passed.

### Deterministic eval suite (SIE-115)

No model call, no key, $0. Run it from `apps/atelier/core`:

```sh
bun run eval   # writes evals/results/ and compares with evals/baseline.json ("baseline: identical")
```

24 cases, 17 negative (71%). Static cases are in `evals/cases.json`. The pipeline cases are built in
`scripts/eval-cases.ts` from the deterministic tools (`get_vehicle`, `line_timeline`, `compare_proportions`,
`credits_for`), so every value comes from the fact set. `src/eval-suite.test.ts` checks the schema, unique IDs,
the negative share, extension coverage and that every row passes.

| Mechanic | Cases | Negatives | What it covers                                                                                                                           |
| -------- | ----- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| pipeline | 15    | 11        | One valid spec per extension (VehicleProfile, GenerationTimeline, DesignComparison, LineageList); one violation per domain check rule    |
| FE-01    | 2     | 1         | Two Countach variants with the same name never merge (ID conflict); a homoglyph spelling of the 25th Anniversary merges                  |
| FE-08    | 2     | 2         | A source no tool returned (`unresolved_source`); a null source (`source_unavailable`)                                                    |
| FE-09    | 2     | 1         | An invented detail next to a true Miura length is flagged; LP400 length and wheelbase pass                                               |
| FE-11    | 3     | 2         | A comparison answered with one profile (missing DesignComparison); a Clarify for a sale request (forbidden); the Countach Clarify passes |

Not covered:

- FE-02: Atelier has no router yet, so there are no routing cases.
- The negatives test structured fields. They do not catch a wrong claim written in free text (FE-09 only checks
  numbers and names against the evidence strings).
- Planned components (ProportionLab, InfluenceGraph and the others above) have no cases until they exist.
