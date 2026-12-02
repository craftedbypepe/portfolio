# Case-study log

Notes collected while building, for the case studies. Newest first.

## Shared foundation (Phase 4)

- 2026-12-01: Shared foundation S1–S6 and the Mosaic harness built in one stacked series (#8–#15). Integration found real bugs that unit tests had not: surface ids colliding across visitors, a nested non-focusable scroll region, Back restoring a streaming preview, Bun leaving request bodies empty, CI silently skipping Lua tests (turbo dropped `REDIS_URL`), and two test files racing on one Redis database.
- 2026-12-01: Race Engineering removed from the active repository (SIE-142); the shared base keeps `ui`, `config` and the generic `ai-core` utilities. Phase 4 shared foundation work (S1–S6) tracked in SIE-141.

## Race Engineering Agent (retired)

- 2026-11-19: Phase 4 started. Monorepo scaffolded from scratch. The project was later removed from the roadmap; its code remains in git history only.
