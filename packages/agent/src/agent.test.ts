// SF-06 integration spike: Mastra 1.86.0 + AI SDK 7 inside Express, against genui, with scripted models ($0).
import { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import {
  createRuntime,
  readNdjson,
  settleStream,
  SurfaceStore,
  toNdjson,
  type UISpec,
} from '@portfolio/genui';
import { issueSessionToken, SESSION_COOKIE } from '@portfolio/server-core';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { composeRouter, composeStream, decide, STREAM_ERRORS, type TokenUsage } from './index.js';
import { scriptedModel, type ScriptedStep } from './testing.js';

const SECRET = 's'.repeat(40);
const runtime = createRuntime();
const T = '2026-11-28T10:00:00Z';

// A recorded fact tool (Zod 4 schemas, SF-06 item 1).
const lookupWork = createTool({
  id: 'lookup_work',
  description: 'Look up a work by id in the recorded fact set.',
  inputSchema: z.object({ id: z.string().max(64) }),
  outputSchema: z.object({ title: z.string(), year: z.number().int() }),
  execute: async ({ id }) => {
    if (id === 'broken')
      throw new Error('upstream timeout after 8000ms at https://internal.example');
    return { title: 'Sample chair', year: 1925 };
  },
});

const answer: UISpec = {
  schemaVersion: '1.0',
  surfaceId: 'whatever-the-model-says',
  revision: 99,
  intent: { label: 'understand', confidence: 'high' },
  root: 'card',
  nodes: [
    {
      id: 'card',
      type: 'Card',
      props: { title: 'Sample chair', subtitle: '1925', sourceRef: 'src_work' },
    },
  ],
  sources: [
    {
      id: 'src_work',
      tool: 'lookup_work',
      title: 'Recorded fact set',
      retrievedAt: T,
      trust: 'tool_fact',
      availability: 'available',
    },
  ],
  actions: [{ id: 'a_save', kind: 'save', componentId: 'card', label: 'Save' }],
};
// The model writes units as text; the server frames the stream, so the model's own end unit is dropped.
const answerText = toNdjson(answer);

const servers: { close(): void }[] = [];
afterEach(() => servers.splice(0).forEach((s) => s.close()));

function start(steps: readonly ScriptedStep[], opts: { chunkDelayMs?: number } = {}) {
  const scripted = scriptedModel(steps, { chunkDelayMs: opts.chunkDelayMs ?? 0 });
  const agent = new Agent({
    id: 'composer',
    name: 'composer',
    instructions: 'Compose UI as NDJSON units.',
    model: scripted.model,
    tools: { lookup_work: lookupWork },
  });
  const surfaces = new SurfaceStore(runtime.registry);
  const logs: Record<string, unknown>[] = [];
  const app = express();
  app.use(
    '/api',
    composeRouter({
      runtime,
      surfaces,
      sessionSecret: SECRET,
      agent: () => agent,
      input: (r) => r.message,
      log: (e) => logs.push(e),
    }),
  );
  const server = app.listen(0);
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const session = issueSessionToken(SECRET, Date.now());
  const cookie = `${SESSION_COOKIE}=${session.token}`;
  return { base, cookie, sessionId: session.id, scripted, surfaces, logs };
}

const compose = async (s: ReturnType<typeof start>, message: string, signal?: AbortSignal) =>
  fetch(`${s.base}/compose`, {
    method: 'POST',
    headers: { cookie: s.cookie },
    body: JSON.stringify({ message }),
    ...(signal ? { signal } : {}),
  });

const units = async (res: Response) =>
  (await res.text())
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);

describe('SF-06 Mastra + AI SDK + Express + genui', () => {
  it('1–3: runs a Zod 4 tool, then streams NDJSON that the client validates and settles', async () => {
    const s = start([
      { toolCalls: [{ name: 'lookup_work', input: { id: 'w1' } }] },
      { text: answerText },
    ]);
    const res = await compose(s, 'Tell me about this chair');
    expect(res.headers.get('content-type')).toMatch(/application\/x-ndjson/);
    const asm = runtime.assembler();
    const result = await readNdjson(res.body as ReadableStream<Uint8Array>, asm);
    expect(result.stats).toMatchObject({
      ended: true,
      interrupted: false,
      invalidStates: 0,
      rejectedLines: 0,
    });
    const settled = settleStream(runtime.registry, result, null);
    expect(settled.outcome).toBe('pass');
    // The server owns surface id and revision, whatever the model wrote.
    expect(settled.spec).toMatchObject({ surfaceId: 'main', revision: 1 });
    expect(s.scripted.calls()).toBe(2);
    expect(s.logs).toContainEqual({
      route: 'compose',
      type: 'tool',
      name: 'lookup_work',
      ok: true,
    });
    expect(await s.surfaces.current(s.sessionId, 'main')).toMatchObject({ revision: 1 });
  });

  it('2: structured output through Mastra parses against a Zod 4 schema, and rejects anything else', async () => {
    const route = z.object({ intent: z.enum(['compare', 'navigate']), agentCall: z.boolean() });
    const agentWith = (text: string) =>
      new Agent({
        id: 'router',
        name: 'router',
        instructions: 'Route.',
        model: scriptedModel([{ text }]).model,
      });
    expect(
      await decide(agentWith('{"intent":"navigate","agentCall":false}'), 'sort by date', route),
    ).toEqual({
      ok: true,
      value: { intent: 'navigate', agentCall: false },
    });
    expect((await decide(agentWith('{"intent":"delete_all"}'), 'x', route)).ok).toBe(false);
    const failing = new Agent({
      id: 'r2',
      name: 'r2',
      instructions: 'x',
      model: scriptedModel([{ error: 'overloaded' }]).model,
    });
    expect(await decide(failing, 'x', route)).toEqual({ ok: false, reason: 'model_error' });
  });

  it('4: the tool loop is bounded at 4 steps and ends with a typed error', async () => {
    const s = start([{ toolCalls: [{ name: 'lookup_work', input: { id: 'w1' } }] }]);
    const out = await units(await compose(s, 'loop forever'));
    expect(s.scripted.calls()).toBe(4);
    expect(out.at(-1)).toEqual({ err: { code: 'step_limit', message: STREAM_ERRORS.step_limit } });
  });

  it('4: a client disconnect aborts the model call', async () => {
    const s = start([{ text: answerText.repeat(5) }], { chunkDelayMs: 15 });
    const ctrl = new AbortController();
    const res = await compose(s, 'slow', ctrl.signal);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    ctrl.abort();
    await new Promise((r) => setTimeout(r, 150));
    expect(s.scripted.signals[0]?.aborted).toBe(true);
    expect(await s.surfaces.current(s.sessionId, 'main')).toBeUndefined();
  });

  it('5: tool and model errors become typed errors without leaking details, and keep the last surface', async () => {
    const ok = start([
      { text: answerText },
      { toolCalls: [{ name: 'lookup_work', input: { id: 'broken' } }] },
    ]);
    await units(await compose(ok, 'first'));
    const body = await (await compose(ok, 'second')).text();
    expect(body).toContain('"code":"tool_failed"');
    expect(body).not.toMatch(/internal\.example|8000ms|stack/);
    expect(await ok.surfaces.current(ok.sessionId, 'main')).toMatchObject({ revision: 1 }); // unchanged

    const bad = start([{ error: 'provider 529 overloaded at /srv/secret/path' }]);
    const text = await (await compose(bad, 'x')).text();
    expect(JSON.parse(text.trim())).toEqual({
      err: { code: 'model_error', message: STREAM_ERRORS.model_error },
    });
    expect(text).not.toMatch(/529|secret|stack/);
  });

  it('5: a truncated answer (length) is reported as incomplete, not committed', async () => {
    const s = start([{ text: answerText.slice(0, 200), finish: 'length' }]);
    const out = await units(await compose(s, 'x'));
    expect(out.at(-1)).toMatchObject({ err: { code: 'incomplete' } });
    expect(await s.surfaces.current(s.sessionId, 'main')).toBeUndefined();
  });

  it('6: no valid session, no model call', async () => {
    const s = start([{ text: answerText }]);
    const res = await fetch(`${s.base}/compose`, {
      method: 'POST',
      body: JSON.stringify({ message: 'hi' }),
    });
    expect(res.status).toBe(401);
    const forged = await fetch(`${s.base}/compose`, {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE}=ses_x.1.sig` },
      body: JSON.stringify({ message: 'hi' }),
    });
    expect(forged.status).toBe(401);
    expect(s.scripted.calls()).toBe(0);
    const tooLong = await fetch(`${s.base}/compose`, {
      method: 'POST',
      headers: { cookie: s.cookie },
      body: JSON.stringify({ message: 'x'.repeat(600) }),
    });
    expect(tooLong.status).toBe(400);
  });

  it('events: declared actions on the stored surface are accepted once; other sessions are refused', async () => {
    const s = start([{ text: answerText }]);
    await units(await compose(s, 'x'));
    const event = {
      v: 1,
      eventId: '00000000-0000-4000-8000-000000000001',
      sessionId: s.sessionId,
      surfaceId: 'main',
      revision: 1,
      componentId: 'card',
      actionId: 'a_save',
      payload: { itemId: 'card' },
      ts: T,
    };
    const post = (body: object) =>
      fetch(`${s.base}/events`, {
        method: 'POST',
        headers: { cookie: s.cookie },
        body: JSON.stringify(body),
      });
    expect(await (await post(event)).json()).toEqual({ accepted: true, kind: 'save' });
    expect(await (await post(event)).json()).toMatchObject({
      accepted: false,
      code: 'duplicate_event',
    });
    expect((await post({ ...event, sessionId: 'ses_someoneelse99' })).status).toBe(403);
  });

  it('Stage B: reports token usage over all steps and passes fixed model settings to every call', async () => {
    const scripted = scriptedModel([
      { toolCalls: [{ name: 'lookup_work', input: { id: 'w1' } }] },
      { text: answerText },
    ]);
    const agent = new Agent({
      id: 'composer',
      name: 'composer',
      instructions: 'Compose UI as NDJSON units.',
      model: scripted.model,
      tools: { lookup_work: lookupWork },
    });
    let usage: TokenUsage | null | undefined;
    for await (const _ of composeStream({
      agent,
      input: 'Tell me about the chair',
      signal: new AbortController().signal,
      modelSettings: { maxOutputTokens: 300, maxRetries: 0 },
      onEvent: (e) => {
        if (e.type === 'finish') usage = e.usage;
      },
    }));
    // Scripted usage: 10 output tokens for the tool step, one per character for the text step.
    expect(usage).toEqual({
      inputTokens: 0,
      outputTokens: 10 + answerText.length,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(scripted.model.doStreamCalls.map((c) => c.maxOutputTokens)).toEqual([300, 300]);
  });

  it('Stage B: hands every model line to onLine, marking the ones the framing dropped', async () => {
    const scripted = scriptedModel([
      { text: 'Here is the screen:\n```json\n' + answerText.split('\n')[0] + '\n```\n' },
    ]);
    const agent = new Agent({
      id: 'composer',
      name: 'composer',
      instructions: 'Compose UI as NDJSON units.',
      model: scripted.model,
    });
    const seen: [string, boolean][] = [];
    for await (const _ of composeStream({
      agent,
      input: 'Tell me about the chair',
      signal: new AbortController().signal,
      onLine: (line, accepted) => seen.push([line, accepted]),
    }));
    expect(seen.map(([, ok]) => ok)).toEqual([false, false, true, false]);
  });

  it('keeps a unit written after prose on the same line, and drops the prose', async () => {
    const first = answerText.split('\n')[0]!;
    const scripted = scriptedModel([{ text: `I checked the facts.${first}\n` }]);
    const agent = new Agent({
      id: 'composer',
      name: 'composer',
      instructions: 'Compose UI as NDJSON units.',
      model: scripted.model,
    });
    const out: string[] = [];
    for await (const line of composeStream({
      agent,
      input: 'Tell me about the chair',
      signal: new AbortController().signal,
    }))
      out.push(line);
    expect(out[0]).toBe(JSON.stringify(JSON.parse(first)));
  });
});
