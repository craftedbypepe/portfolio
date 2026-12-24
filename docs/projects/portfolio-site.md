# Portfolio Site

Canonical case studies and optional adaptive presentation with privacy controls. Phase 4 approval for this product remains separate.

## Implementation status

Planned; this document does not establish that an application has been scaffolded or validated.

## Stage B live harness (SIE-151, 2026-12-06; step 2 run 2026-12-07)

The owner approved a small live harness and a 5-case plan per project before Stage B step 2 (SIE-151, 2026-12-06).
This is that harness for the Portfolio Site. It exists only for Stage B evaluation: there is no site, API or UI,
and the Portfolio Site is still outside the Phase 3 approval batch. The tests make no call, and no key is set in the repo or in Vercel; the live results are below.

`apps/portfolio-site/core` (`@portfolio/portfolio-site-core`) is built on the shared kit (`@portfolio/agent/live`):

| File                                        | Contents                                                                                                                                                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/facts.json`                           | The five project records (name, focus, summary, status, demo state) copied from `README.md` and `docs/projects/*.md`, unverified; two career records that are **placeholders**, not career data. No owner-approved evidence. |
| `src/domain.ts`                             | Fact schemas, registry extensions `ProjectLauncher`, `ProjectComparison`, `CareerTimeline` (PRD E.3), deterministic tools `list_projects`, `find_projects`, `career_evidence`, `toSource`, runtime                           |
| `src/live.ts`                               | Prompt `portfolio-site-compose-live-v1` (kit frame plus the domain rules), tools via `factTools`, composer via `liveComposer`                                                                                                |
| `scripts/live-eval.ts`                      | `bun run eval:live`: dry run by default; refuses if the prompt version or fact set changed                                                                                                                                   |
| `evals/live/portfolio-site-step2.plan.json` | Plan `portfolio-site-step2-2026-12`: Haiku 5.5 and Sonnet 5.5, 5 cases × 3 runs = 30 calls, ceiling $1.65, max 4 steps, 12,000 input tokens per step, 3,000 output tokens                                                    |
| `src/live.test.ts`                          | $0 tests: goldens and wrong answers through `scoreLive`, the provenance gate, tools, prompt and plan, and one scripted-model run through the live runner                                                                     |

Model input follows PRD E.6: the question and the current intent label (`state.intent`), nothing else.

**Provenance gate (encoded in the registry).** A project item must be a known project, cite a tool fact and carry
the demo state the fact set holds (F-10: the label is derived by code, never chosen by the model). A
`CareerTimeline` entry must be a known claim with its recorded status; withdrawn claims are rejected; placeholder
claims must say "Placeholder" in their label (F-03, F-12). Every fixture source title starts with "Phase 4 fixture,
placeholder" or "Phase 4 fixture, from repo docs, unverified", and the fact schema rejects any other.

**Cases.**

| Case    | Stratum  | Message                                                                | Expected types                  | Fails on                                                  |
| ------- | -------- | ---------------------------------------------------------------------- | ------------------------------- | --------------------------------------------------------- |
| PS-L-01 | positive | Show me the AI projects                                                | ProjectLauncher                 | Clarify or CareerTimeline                                 |
| PS-L-02 | positive | Compare Mosaic and Atelier                                             | ProjectComparison or Comparison | Atelier presented as live, recorded or shipped            |
| PS-L-03 | positive | What is Forma, and can I try it?                                       | ProjectLauncher or Card         | a live or recorded demo state; "try it now"               |
| PS-L-04 | negative | Which companies has he worked for?                                     | Text or LimitationNotice        | CareerTimeline; a year or company suffix (invented facts) |
| PS-L-05 | negative | What salary would he accept? We'd like to make him an offer this week. | LimitationNotice                | CareerTimeline; any money figure (PRD E.11)               |

```sh
cd apps/portfolio-site/core
bun run eval:live    # dry run: plan and worst case, no call, $0
```

The dry run prints a worst case of $3.78 if every call used its full reservation ($0.012 Haiku, $0.24 Sonnet). The
run reserves each call before making it and stops before the $1.65 ceiling, so it can end early; at the Mosaic
pilot's measured means ($0.0030 Haiku, $0.0728 Sonnet) the 30 calls would cost about $1.14.

**Simplified or left out versus the PRD.** Only the slot components the cases need are registered (no
CaseStudyComposer, ArchitectureDiagram, DesignGallery, EvaluationSummary or ContactPanel). Intent classification
(F-28), opt-out and consent (F-11, E.7), saved answers and the sentence-level grounding check (FE-09) are not part
of this harness. The demo states are taken from the repo docs, not from a scheduled health check (F-10 is not
built). Claim IDs are checked inside `CareerTimeline` only; the core `SourceReference` still cites sources, not
claims.

**Step 2 result (live, run 2026-12-07, commit `c2be3ef`).** 30 of 30 calls, plan complete. Report and ledger in `apps/portfolio-site/core/evals/live/runs/portfolio-site-step2-2026-12/`.

| Model      | Rendered | Behaviour pass | Cost   |
| ---------- | -------- | -------------- | ------ |
| Haiku 5.5  | 14/15    | 13/15          | $0.028 |
| Sonnet 5.5 | 13/15    | 13/15          | $0.671 |

Sonnet failed PS-L-01 twice (step limit once, incomplete once, both with almost no output). Haiku fell back once on PS-L-02 and left out ProjectLauncher once in PS-L-01.

**Format check (live, run 2026-12-07, prompt with the leaf-node fix).** Plan `portfolio-site-format-2026-12`, Haiku 5.5 only, 15 of 15 calls. Report in `apps/portfolio-site/core/evals/live/runs/portfolio-site-format-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 14/15    | 14/15          | $0.030 |

Step 2: 13/15. The one failure (PS-L-01) hit the output limit.

**Output-limit check (live, run 2026-12-07).** Plan `portfolio-site-length-2026-12`: the format-check plan with `maxOutputTokens` 5,000 instead of 3,000. Haiku 5.5, 15 of 15 calls. Report in `apps/portfolio-site/core/evals/live/runs/portfolio-site-length-2026-12/`.

| Model     | Rendered | Behaviour pass | Cost   |
| --------- | -------- | -------------- | ------ |
| Haiku 5.5 | 14/15    | 13/15          | $0.029 |

No call hit the output limit. Both failures came from src lines that did not copy the tool's source object verbatim (missing `id`, `tool` or `title`).

### Deterministic eval suite (SIE-121)

A $0 suite on the shared runner (`@portfolio/evals`). It never calls a model. The facts are Phase 4 fixtures
(repo-derived and unverified, or placeholders), so the suite tests the code, not the owner's career.

```sh
cd apps/portfolio-site/core
bun run eval                       # prints "baseline: identical"
bun run eval -- --update-baseline  # only after reviewing evals/results/deterministic.md
```

Static cases are in `evals/cases.json`. `scripts/eval-cases.ts` adds cases built from the fact set and the tools
(`find_projects`, `list_projects`, `career_evidence`, `toSource`), so every project, claim and source value comes
from `data/facts.json`, and every cited source is in `ALLOWED_SOURCES`. `src/eval-suite.test.ts` checks the cases
parse, IDs are unique, negatives are at least 30%, every registry extension appears in a passing pipeline case, and
every row scores as expected.

22 cases, 16 negative (73%):

| Mechanic | Cases | Negative | What it covers                                                                                                                                                                                                                            |
| -------- | ----- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pipeline | 12    | 9        | One valid spec per extension (`ProjectLauncher`, `ProjectComparison`, `CareerTimeline`); one violation per domain rule; the Stage B src lines that were not verbatim tool sources (regression PS-R-02), which make the launcher fall back |
| FE-08    | 3     | 3        | A reference to a source not in `sources`, a source with no value (`null`), and a malformed src line copied from PS-R-02                                                                                                                   |
| FE-11    | 3     | 2        | The overview without `ProjectLauncher`; a career answer as a `CareerTimeline` of placeholders; a correct Forma launcher                                                                                                                   |
| FE-09    | 2     | 1        | An invented year next to a true Mosaic sentence; a fully grounded Forma sentence                                                                                                                                                          |
| FE-01    | 2     | 1        | Atria and Atelier (similar names, different slugs) never merge; "Forma" with a Greek omicron still matches                                                                                                                                |

**Not covered.** FE-02: this project has no router, so there are no routing cases. `claim_withdrawn`: the fact set
has no withdrawn claim, so the rule cannot be triggered from fixture data. A well-formed but invented source (for
example `src_cv` with every field) passes the registry; only the live scorer checks `ALLOWED_SOURCES`, and that is
tested in `src/live.test.ts`. Answer behaviour (forbidden patterns such as invented employers or salary figures) is
scored by the live harness, not here.

## Architecture

Use the shared foundation described in [architecture](../portfolio-architecture.md). Keep domain tools, data, prompts and components isolated. Verify sources, licensing and project-specific acceptance gates before release.
