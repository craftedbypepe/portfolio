# Portfolio 27 architecture

Status as of 2026-12-01: the Phase 4 shared foundation (S1–S6) and the Mosaic technical harness are implemented in
PRs #8–#15 (SIE-141). Live AI is **off**: no provider package or key exists. Cap amounts were approved on 2026-12-02 ($5/day and $50/month per app, $100/month global) but are not set in any environment.

## Runtime flow

```mermaid
flowchart TD
 U[User] --> W[React app: React Router + Zustand + sketch theme]
 W -->|local filter/sort/back: no agent call| W
 W -->|recorded mode| F[demo: versioned NDJSON fixtures]
 W -->|live mode, not enabled| X[Express API]
 X --> S[server-core: session, Turnstile, rate and concurrency limits, atomic cost reservation]
 S --> A[agent: Mastra on AI SDK, bounded tool loop]
 A <--> T[Domain tools over sourced facts]
 A --> N[NDJSON units, server-framed]
 F --> G
 N --> G[genui: cumulative stream guard, validation, bounded repair, fallback]
 G --> R[Trusted React renderer]
 R --> E[Typed events] --> V[SurfaceStore: session, revision, action, payload, replay]
```

The model proposes composition as data, never code. Tools own facts. Unknown components, unsafe URLs, unsourced facts
and invalid events are rejected; failures keep the last valid surface.

## Packages

| Package                      | Responsibility                                                                                           | Runs in       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- | ------------- |
| `packages/config`            | TypeScript and ESLint presets (incl. the Mastra `ee/` import ban)                                        | tooling       |
| `packages/ui`                | shadcn/ui, AI Elements, sketch theme, tokens, Storybook; Vite library build                              | browser, Node |
| `packages/genui`             | Registry + extensions, UISpec validation, repair, NDJSON stream guard, events, React renderer (`/react`) | browser, Node |
| `packages/evals`             | Case contract, FE mechanics, scorecards, agreement, packets, replication, `runSuite`                     | Node          |
| `packages/server-core`       | Atomic layered cost ledger (Upstash Lua), LiveGate, limits, sessions, Turnstile, safe URLs, env config   | server only   |
| `packages/agent`             | Mastra + AI SDK bridged to NDJSON; Express compose/events router; scripted models (`/testing`)           | server only   |
| `packages/demo`              | Recorded fixtures: format, integrity, playback, expiry; `ModeBadge` (`/react`)                           | browser, Node |
| `packages/ai-core`           | `MODELS` tiering, `demoKey`, `stableStringify`                                                           | browser, Node |
| `packages/node-smoke`        | Imports built packages from plain Node (CI guard)                                                        | CI            |
| `apps/mosaic/{core,api,web}` | First consumer: domain contracts, harness API, harness web app                                           | —             |
| `apps/forma/core`            | Forma spatial engine (Stage A port, SIE-119); no shared-package dependency, no UI or API yet             | browser, Node |

Each future product follows the Mosaic shape: `apps/<product>/core` (domain contracts, tools, registry extensions,
eval suite), `api` (Express + agent) and `web` (React app). Shared code is extracted only after a second consumer
needs it.

## Validation gates (status)

| Gate                                             | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lockfile and ESM packaging; Node parity          | Done (S1; node-smoke in CI)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Mastra + AI SDK transport on recorded fixtures   | Done (S2 spike); Vercel cold start measured 2026-12-02 (SF-06 5b)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Atomic caps and replay protection before live AI | Done in code and on real Redis in CI; amounts approved 2026-12-02, not set                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Live-model evaluation                            | Stage B approved 2026-12-02 (SIE-151); Mosaic pilot run 2026-12-06 (Sonnet 10/15 rendered, Haiku 0/15); re-pilot on prompt v2 run 2026-12-06 (Haiku 9/15 rendered, Sonnet 10/15); step 2 run 2026-12-07 across six projects, 180 of 180 calls, $5.66 recorded (Haiku 73/90 behaviour pass, Sonnet 69/90 as scored); Forma recheck 2026-12-07 (Sonnet 15/15); format check on the chosen models 2026-12-07 (Mosaic Sonnet 15/15, Forma 15/15, Portfolio Site 14/15, Atelier 13/15, Atria 12/15, Habitat 11/15 on Haiku; $1.03); output-limit check at 5,000 tokens 2026-12-07 (Atelier 15/15, Atria 13/15, Portfolio Site 13/15, Habitat 12/15; $0.17); Stage B spend $7.66 of $10; **Stage B gate passed** (owner, 2026-12-07) |
| Accessibility                                    | axe in CI on the Mosaic harness at 4 viewports; screen reader untested                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Source licensing, hosting eligibility            | G1: Vercel settled 2026-12-09 (Hobby during build, Pro before the Portfolio Site launch, SIE-152); [removed museum] and Open-Meteo enquiries sent 2026-12-09, awaiting replies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Environment variables (server only; never in git)

| Variable                                                                      | Used by       | Notes                                                                           |
| ----------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------- |
| `LIVE_AI_ENABLED`                                                             | server-core   | `true` requests live mode; still needs everything below                         |
| `SESSION_SECRET`                                                              | server-core   | ≥ 32 characters                                                                 |
| `TURNSTILE_SECRET_KEY`                                                        | server-core   | Cloudflare Turnstile server key                                                 |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` (or `KV_REST_API_URL` / `_TOKEN`)         | server-core   | counters, ledger, surfaces                                                      |
| `COST_CAP_APP_DAY_USD`, `COST_CAP_APP_MONTH_USD`, `COST_CAP_GLOBAL_MONTH_USD` | server-core   | **No defaults.** All three or live stays off. Approved 2026-12-02: 5 / 50 / 100 |
| `REDIS_URL`                                                                   | tests only    | real-Redis Lua tests (CI service container)                                     |
| `CHROME_PATH`                                                                 | browser smoke | optional override                                                               |

OpenUI, A2UI, AG-UI and CopilotKit are not dependencies. No shared database or authentication platform in v1.
