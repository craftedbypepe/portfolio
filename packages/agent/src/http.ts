// Express boundary for composition and events (SF-06 item 6, SF-04, SF-13). Session first, then input, then
// the model. The server owns surface ids and revisions: the model's header is overwritten before forwarding.
import type { Agent } from '@mastra/core/agent';
import { settleStream, type Runtime, type SurfaceStore, type UISpec } from '@portfolio/genui';
import {
  InputError,
  parseInput,
  readCookie,
  SESSION_COOKIE,
  verifySessionToken,
} from '@portfolio/server-core';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import { composeStream, MAX_STEPS } from './compose.js';

export const ComposeRequest = z.strictObject({
  message: z.string().trim().min(1).max(500),
  surfaceId: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,47}$/)
    .default('main'),
});
export type ComposeRequest = z.infer<typeof ComposeRequest>;

export interface ComposeDeps {
  runtime: Runtime;
  surfaces: SurfaceStore;
  sessionSecret: string;
  /** The agent for this request. Recorded/mocked in Phase 4; live models need owner approval. */
  agent: (req: ComposeRequest, previous: UISpec | null, sessionId: string) => Agent;
  /** Builds the model input from the request, the current surface and the session (context for follow-ups). */
  input: (
    req: ComposeRequest,
    previous: UISpec | null,
    sessionId: string,
  ) => Parameters<Agent['stream']>[0];
  /** Called with the authoritative spec after a stream settles (pass or repair), to update session state. */
  onSettled?: (sessionId: string, req: ComposeRequest, spec: UISpec) => void | Promise<void>;
  maxSteps?: number;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

const sessionOf = (deps: ComposeDeps, req: Request) =>
  verifySessionToken(
    deps.sessionSecret,
    readCookie(req.headers.cookie, SESSION_COOKIE),
    (deps.now ?? Date.now)(),
  );

const fail = (res: Response, status: number, error: string) => res.status(status).json({ error });

export function composeRouter(deps: ComposeDeps): Router {
  const router = express.Router();
  // Read every body as text and parse it ourselves (parseInput). A predicate, not '*/*': Bun's node:http
  // compatibility layer did not match the wildcard, which left bodies empty.
  router.use(express.text({ type: () => true, limit: '16kb' }));

  router.post('/compose', async (req, res) => {
    const sessionId = sessionOf(deps, req);
    if (!sessionId) return fail(res, 401, 'no-session'); // before any model work
    let body: ComposeRequest;
    try {
      body = parseInput(ComposeRequest, req.body);
    } catch (e) {
      return fail(res, 400, e instanceof InputError ? e.code : 'invalid_input');
    }

    const previous = (await deps.surfaces.current(sessionId, body.surfaceId)) ?? null;
    const revision = (previous?.revision ?? 0) + 1;
    const ctrl = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) ctrl.abort();
    });

    res.status(200).set({
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.flushHeaders();

    const assembler = deps.runtime.assembler();
    for await (let line of composeStream({
      agent: deps.agent(body, previous, sessionId),
      input: deps.input(body, previous, sessionId),
      signal: ctrl.signal,
      maxSteps: deps.maxSteps ?? MAX_STEPS,
      onEvent: (e) => deps.log?.({ route: 'compose', ...e }),
    })) {
      const unit = JSON.parse(line) as Record<string, unknown>;
      if (unit['h'] && typeof unit['h'] === 'object')
        line = JSON.stringify({ h: { ...unit['h'], surfaceId: body.surfaceId, revision } });
      assembler.push(line);
      if (ctrl.signal.aborted) break;
      res.write(`${line}\n`);
    }
    const settled = settleStream(deps.runtime.registry, assembler.finish(), previous, {
      surfaceId: body.surfaceId,
      revision,
    });
    if (settled.outcome !== 'fallback') {
      await deps.surfaces.put(sessionId, settled.spec);
      await deps.onSettled?.(sessionId, body, settled.spec);
    }
    deps.log?.({
      route: 'compose',
      outcome: settled.outcome,
      reason: settled.reason,
      repairs: settled.repairs.length,
    });
    res.end();
  });

  router.post('/events', async (req, res) => {
    const sessionId = sessionOf(deps, req);
    if (!sessionId) return fail(res, 401, 'no-session');
    let event: unknown;
    try {
      event = parseInput(z.record(z.string(), z.unknown()), req.body, 4_000);
    } catch (e) {
      return fail(res, 400, e instanceof InputError ? e.code : 'invalid_input');
    }
    if ((event as { sessionId?: unknown }).sessionId !== sessionId)
      return fail(res, 403, 'session_mismatch');
    const verdict = await deps.surfaces.handle(event);
    res
      .status(verdict.accepted ? 200 : 409)
      .json(verdict.accepted ? { accepted: true, kind: verdict.kind } : verdict);
  });

  return router;
}
