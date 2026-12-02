# Portfolio 27 architecture

## Target architecture (conditional planning approval)

Browser: React + React Router + Zustand + shadcn/ui + Tailwind.
API: Express on Vercel Functions. Agent: Mastra + AI SDK (integration pending).
Shared runtime: Zod registry, flat UISpec, NDJSON units, cumulative validation, trusted React renderer, typed revision events.

```mermaid
flowchart TD
 U[User] --> R[React shell]
 R --> E[Typed events]
 E --> X[Express API]
 X --> M[Mastra and AI SDK]
 M <--> D[Domain tools and source facts]
 M <--> L[Model provider]
 M --> N[NDJSON stream]
 N --> Z[Zod and semantic validation]
 Z --> V[Trusted renderer]
 V --> R
 X --> C[Upstash caps and session state]
```

AI proposes composition, never executable code. Deterministic tools own facts and calculations. Reject unknown components, invalid events and unresolved sources. Preserve last good surface on failure. Local interactions stay local.

## Shared packages

Existing: config, ui, ai-core. Race Engineering and telemetry were removed (SIE-142).
Planned: genui (registry, validation, stream and event contracts), server-core (security, session, atomic caps).
Build the first vertical slice in Mosaic and extract reusable code after proving the integration.

## Validation gates

- Verify lockfile and ESM packaging; run browser/Node parity.
- Validate Mastra and AI SDK transport on recorded fixtures.
- Test atomic caps and replay protection before live AI.
- Live-model evaluation requires separate budget approval.
- Accessibility, source licensing and hosting eligibility must be resolved before applicable release gates.

OpenUI, A2UI and AG-UI are not required dependencies. No shared database or authentication platform planned for v1.
