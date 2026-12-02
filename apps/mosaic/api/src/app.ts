// Mosaic Phase 4 harness API (SIE-149). Express on the shared foundation: sessions and limits from server-core,
// Mastra orchestration from @portfolio/agent, genui validation, Mosaic tools over the recorded fact set.
// Live AI is OFF: the composer is a deterministic stand-in, and no provider package or key exists.
import { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import { composeRouter } from '@portfolio/agent';
import { SurfaceStore } from '@portfolio/genui';
import {
  INITIAL_STATE,
  mosaicRuntime,
  nextState,
  route,
  TOOLS,
  type MosaicState,
} from '@portfolio/mosaic-core';
import {
  configFromEnv,
  describeConfig,
  issueSessionToken,
  LiveGate,
  sessionCookie,
  type ServerConfig,
} from '@portfolio/server-core';
import express, { type Express } from 'express';
import { standInComposer } from './stand-in.js';

const tools = Object.fromEntries(
  Object.entries(TOOLS).map(([id, t]) => [
    id,
    createTool({
      id,
      description: `Mosaic fact tool: ${id}`,
      inputSchema: t.input,
      execute: async (input) => ({ result: (t.run as (i: unknown) => unknown)(input) }),
    }),
  ]),
);

export function createApp(
  opts: { config?: ServerConfig; sessionSecret?: string; now?: () => number } = {},
): Express {
  const config = opts.config ?? configFromEnv();
  // A demo session secret is generated per process when none is configured: recorded mode needs no persistence.
  const sessionSecret = opts.sessionSecret ?? config.sessionSecret ?? crypto.randomUUID().repeat(2);
  const runtime = mosaicRuntime();
  const surfaces = new SurfaceStore(runtime.registry);
  const states = new Map<string, MosaicState>(); // Phase 4: in-memory session state (Upstash-backed later)
  const gate = new LiveGate({ app: 'mosaic', config, counters: null, ledger: null });
  const agent = new Agent({
    id: 'mosaic-composer',
    name: 'Mosaic composer',
    instructions: 'Compose Mosaic UI as NDJSON units from tool facts only.',
    model: standInComposer(),
    tools,
  });

  const app = express();
  app.disable('x-powered-by');
  app.get('/api/health', async (_req, res) => {
    res.json({
      mode: 'recorded',
      composer: 'deterministic stand-in',
      live: await gate.status(),
      config: describeConfig(config),
    });
  });
  app.post('/api/session', (_req, res) => {
    // Recorded mode spends nothing, so no Turnstile here. A live session must pass Turnstile first (server-core).
    const { token } = issueSessionToken(sessionSecret, (opts.now ?? Date.now)());
    res.setHeader('Set-Cookie', sessionCookie(token)).status(204).end();
  });
  app.use(
    '/api',
    composeRouter({
      runtime,
      surfaces,
      sessionSecret,
      ...(opts.now ? { now: opts.now } : {}),
      agent: () => agent,
      input: (req, _prev, sessionId) =>
        JSON.stringify({ message: req.message, state: states.get(sessionId) ?? INITIAL_STATE }),
      onSettled: (sessionId, req, spec) => {
        const state = states.get(sessionId) ?? INITIAL_STATE;
        states.set(sessionId, nextState(state, route(req.message, state), spec));
      },
    }),
  );
  return app;
}
