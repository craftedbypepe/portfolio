# Mosaic

Creative discovery across design disciplines; explore documented relationships, compare works and curate exhibitions.

## Implementation status

**Phase 4 technical integration harness** (SIE-149). It is not the Phase 6 product: no corpus, no real source
adapters, no images, no final design, no live model. Everything runs in recorded mode with no keys.

| Workspace          | Role                                                                                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mosaic/core` | Domain contracts: fact schemas, registry extensions (EntityProfile, WorkGallery, RelationList, ExhibitionBoard), deterministic tools, router, composer, state reducer, signature journey, Mosaic eval suite |
| `apps/mosaic/api`  | Express + Mastra (`@portfolio/agent`) with a **deterministic stand-in composer**, Mosaic tools, sessions, events; records the journey into demo fixtures (`bun run record`)                                 |
| `apps/mosaic/web`  | Vite + React + React Router + Zustand on the sketch theme; plays recorded fixtures through genui; browser smoke (`bun run smoke`)                                                                           |

Flow proven: request → intent (router) → tools over recorded facts (Mastra tool loop) → NDJSON UISpec stream →
genui validation → trusted React render → typed event (SurfaceStore) → contextual state update (focus, selection,
theme, history).

### Data

`apps/mosaic/core/data/facts.json` is a **hand-written technical fixture** taken from the PRD v2 signature journey,
labelled unverified in every source. It is not the approved corpus. Dates, attributions (e.g. Cesca) and
relationships must be re-sourced from Wikidata, ULAN and museum records before product use. No images, so no
rights questions arise in Phase 4.

### What the harness validates

- Signature journey (PRD v2 §F) steps 1–7, each composition valid first time; 0 invalid preview states.
- I05 compare → refine keeps the selection; I11 curate → refine keeps the theme; Back restores the exact composition.
- F-06/PC-05: no thematic link or contemporary addition shown as documented; documented links need a tool fact.
- FE-01, FE-02, FE-08, FE-09, FE-11 Mosaic cases (`bun run eval` in `apps/mosaic/core`).
- Browser: axe 0 violations after every step, no horizontal overflow, focus on new heading, at 390×844, 834×1194,
  1280×800 and 1536×960.

### Not validated (later phases or owner decisions)

Live model quality (Stage B), real source adapters and rights tiers with images, RelationGraph, F-12–F-15,
screen-reader testing, performance targets.

## Architecture

Uses the shared foundation in [architecture](../portfolio-architecture.md). Domain tools, data, prompts and
components stay in `apps/mosaic/*`.

### Vercel deployment (live since 2026-12-02, recorded mode)

`apps/mosaic/vercel.json` defines one Vercel project with two services (Vercel Services, beta): `web` (Vite, public
at `/`) and `api` (Express, public at `/api/*`, served from `api/dist-vercel/app.mjs`, one self-contained ESM bundle built by `bun run build:vercel`; Vercel's default `dist/` output is not used because the function loads its `.js` files as CommonJS). Both install
and build from the repo root because they depend on workspace packages. There are no service bindings: the web
harness plays the recorded journey bundled into the page and never calls the API. Project settings: name `portfolio-mosaic`,
Root Directory `apps/mosaic`, Hobby. The only environment variable is `SESSION_SECRET`; no provider keys, caps,
Upstash or Turnstile, so live AI stays off. The API is public so the SF-06 cold-start check can run; in recorded
mode it has no keys and no cost.

Production (https://portfolio-mosaic.vercel.app, deployment `dpl_ENCw3AAP4nCFxPdqyAbGXwBFHJNN`, commit `d13427a`),
checked on 2026-12-02: `GET /api/health` returns 200 with `mode: recorded` and `live: false (disabled)`;
`POST /api/session` returns 204; `/` returns 200. The first request after the deploy took 0.45 s to first byte,
measured with curl from one client; the next four took 0.28–0.54 s. Vercel's request logs have no duration field, so
the server-side cold start is not measured separately.
