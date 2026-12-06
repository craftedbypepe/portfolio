# Portfolio 27

A design-led collection of interactive AI product experiences, sharing a trusted generative UI runtime and engineering foundation.

## Active projects

| Project        | Focus                                               | Implementation status                                     |
| -------------- | --------------------------------------------------- | --------------------------------------------------------- |
| Mosaic         | Creative discovery and design history               | Phase 4 technical harness (recorded, no keys)             |
| Atelier        | Automotive design atlas                             | Planned                                                   |
| Atria          | London museum discovery and itinerary planning      | Planned                                                   |
| Habitat        | Lifestyle and geographic intelligence               | Planned                                                   |
| Forma          | Sketch-to-3D spatial studio                         | Spatial engine ported (no UI or API); recognition blocked |
| Portfolio Site | Adaptive case studies and professional presentation | Planned                                                   |

Race Engineering was permanently removed from the roadmap and from this repository on 2026-12-01 (SIE-142); it survives only in git history. Tokensmith is experimental and outside the active delivery scope.

## Architecture

React, TypeScript, Vite, React Router, Zustand, shadcn/ui and Tailwind CSS form the presentation layer. A custom Zod-based runtime validates model-proposed UI specifications before trusted React components render them. Express serves domain tools and AI integration. Mastra and AI SDK are the selected orchestration stack; the Phase 4 integration spike passed on scripted models (see docs/spikes/sf-06-mastra-integration.md). Live models are not enabled.

See [architecture](docs/portfolio-architecture.md) and [agent instructions](AGENTS.md).

## Repository layout

```text
apps/mosaic/core/       Mosaic domain contracts, tools, router, composer, eval suite
apps/mosaic/api/        Mosaic harness API (Express + Mastra, stand-in composer)
apps/mosaic/web/        Mosaic harness web app (recorded demo, browser smoke)
apps/forma/core/        Forma spatial engine: canonical state, validator, edit commands, undo/redo
packages/config/        Shared tooling presets
packages/ui/            Design system and Storybook
packages/genui/         Generative UI runtime: registry, validation, NDJSON stream, events, React renderer
packages/evals/         Eval harness: case contract, FE mechanics, scorecards, agreement, replication
packages/server-core/   Server-only: atomic cost caps, limits, sessions, replay, Turnstile, safe URLs
packages/agent/         Mastra + AI SDK orchestration bridged to genui NDJSON inside Express
packages/demo/          Recorded demo mode: versioned NDJSON fixtures, playback, expiry, mode label
packages/ai-core/       Model tiering and demo-mode request keys
packages/node-smoke/    Imports every built shared package from plain Node (CI guard)
```

Planned: one web/API pair per active product, plus shared generative UI and server-core packages. These are target boundaries, not claims of completed scaffolding.

## Development

Use Bun 1.3.10 (the root manifest pin).

```sh
bun install --frozen-lockfile
bun run fixtures:check   # recorded demo fixtures: integrity and expiry
bun run dev
bun run build
bun run test
bun run lint
bun run type-check
bun run format:check
```

The existing demo workflow is intended to run without API keys. New products must preserve that capability. Never commit credentials or enable paid model calls without authorization.

## UI review

Capture screenshots at 390×844, 834×1194, 1280×800 and 1536×960 for UI changes. Build the relevant app or Storybook first.

```sh
bun run screenshots --serve packages/ui/storybook-static --out .screenshots/pr-12 --shot sample="/iframe.html?id=sketch-primitives--sample-screen&viewMode=story" --dark
bun run screenshots:publish 12 .screenshots/pr-12 --ticket SIE-72
```

The existing screenshot workflow uses the pr-assets branch; do not merge it.

## License

Code: MIT (see LICENSE). Third-party datasets and assets have separate terms; see THIRD_PARTY.md, which also keeps the historical notice for Race data in git history. Public availability does not imply reuse permission.
