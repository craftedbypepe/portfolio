# SF-06 · Mastra integration spike (SIE-146)

Date: 2026-12-01 · Mastra `@mastra/core@1.86.0` (exact pin, Apache-2.0, published 2026-11-25) · AI SDK `ai@7.0.179`
(provider spec v4) · Zod 4.6.7 · Express 5.3.0 · Bun 1.3.10 / Node 24.15 · macOS.
All model responses are **scripted** (`@portfolio/agent/testing`, AI SDK `MockLanguageModelV4`). No provider
package is installed, no key was used, no paid call was made.

**Verdict: Mastra works for the approved architecture. No fallback (AI SDK `ToolLoopAgent`) is needed.** The
Vercel cold start was measured on 2026-12-02 (item 5b); the 300 s streaming limit stays untested until live mode.

| #   | Check (Shared plan SF-06)                                               | Result       | Evidence                                                                                                                                                                                                                                                                                                                          |
| --- | ----------------------------------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Mastra `Agent` + `createTool` with Zod 4 schemas compile and type-check | Pass         | `packages/agent` type-checks; tool executes in test 1                                                                                                                                                                                                                                                                             |
| 2   | Structured output                                                       | Pass         | `decide()` returns a Zod-parsed object; an off-schema object and a model error are typed failures                                                                                                                                                                                                                                 |
| 3   | Agent stream → NDJSON UISpec units over HTTP, validated by genui        | Pass         | Test 1: 0 invalid preview states, settle = `pass`; server overrides surface id and revision                                                                                                                                                                                                                                       |
| 4   | Bounded loop (≤ 4 steps) and cancel propagation                         | Pass         | Endless tool loop stops at exactly 4 model calls (`step_limit`); a client disconnect sets the model's `abortSignal.aborted = true`                                                                                                                                                                                                |
| 5   | Errors propagate as typed stream errors; last surface kept              | Pass         | `tool_failed`, `model_error`, `incomplete`; raw messages, URLs and stacks never reach the client; stored surface unchanged                                                                                                                                                                                                        |
| 5b  | Runs as a library inside Express on Vercel Functions                    | **Partial**  | Local bundle (Express + Mastra + genui, `bun build --minify`): 7.4 MB, 2.0 MB gzip; cold import ≈ 212 ms under Node 24. On Vercel production (2026-12-02, recorded mode, Node 26): first request after deploy 0.45 s to first byte from one client, warm 0.28–0.54 s. The 300 s streaming limit is **untested** (needs live mode) |
| 6   | Session boundary before the model; no `ee/` imports                     | Pass         | No or forged session → 401 with 0 model calls; `no-restricted-imports` blocks `@mastra/*/ee` in every package                                                                                                                                                                                                                     |
| 7   | Version pinned in `bun.lock`; release cadence                           | Pass / noted | `1.86.0` exact. The Shared plan recorded about 23 releases in 90 days, so upgrades go through a branch with the full suite                                                                                                                                                                                                        |
| 8   | Mastra Studio locally (optional)                                        | Not tried    | Optional                                                                                                                                                                                                                                                                                                                          |

## Observations

- Mastra's `fullStream` `error` chunks carry the provider error **with a stack trace**. `composeStream` maps them
  to fixed messages; this must stay true for any new chunk type.
- Mastra calls the model's `doGenerate` for `generate()` and `doStream` for `stream()`. Scripted models must
  implement both.
- The 7.4 MB bundle is dominated by Mastra. It is far below Vercel's 250 MB function limit. The first request on
  Vercel took 0.45 s (client-side, includes network), so cold start is not a blocker for a demo.

## Not covered (owner decisions or later phases)

- Real provider calls: `@ai-sdk/anthropic` 4.0.106 was added on 2026-12-02 behind `@portfolio/agent/live`, for the
  Stage B evaluation only (SIE-151). The deployed app does not import it. No live call has been made yet.
- Streaming duration on Vercel: needs live mode. The app is deployed as Vercel project `portfolio-mosaic`
  (recorded mode); the old `race-engineering` project and its domain were deleted by the owner on 2026-12-02.
