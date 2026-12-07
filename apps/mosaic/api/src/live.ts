// Mosaic live composer for authorised Stage B evaluation runs (SIE-151). Not used by the deployed app: visitor
// live AI stays off until it is separately approved. The model gets the same input as the stand-in
// ({message, state}), the same tools and the real registry; the server frames and validates everything it writes.
import { Agent } from '@mastra/core/agent';
import { composeStream } from '@portfolio/agent';
import type { LiveCall, LiveComposer, LiveModel, LivePlan } from '@portfolio/evals';
import { registryPrompt } from '@portfolio/genui';
import { mosaicRuntime } from '@portfolio/mosaic-core';
import { mosaicTools } from './tools.js';

// v2 (after the 2026-12-06 pilot): bare component types, one JSON object per line, no empty optional props,
// sourceId → sourceRef spelled out. v3 (after the re-pilot): reply text only (no "output" tool), at most 3 tools,
// no prose before the header, a 60-character intent label, children and action targets must be written.
export const LIVE_PROMPT_VERSION = 'mosaic-compose-live-v4';

export function liveInstructions(): string {
  return `You compose one screen of Mosaic, a design-history explorer, as NDJSON for a validating renderer.

Input: a JSON object {"message": the user's request, "state": session state}. state.focus is the entity in view, state.selection the entities the user picked, state.theme the current exhibition theme. Resolve follow-ups ("that", "they", "compare with ...") against state.

Facts: call the tools first. Use only facts the tools returned in this conversation. Never add dates, works, makers, materials or relationships from memory. Each tool result has "sources": copy the ones you rely on verbatim into src lines.

Output: only NDJSON, one JSON object per line, no prose and no code fences. In this order:
1. {"h":{"schemaVersion":"1.0","surfaceId":"main","revision":1,"intent":{"label":"<short intent, at most 60 characters>","confidence":"high|medium|low"},"root":"<root node id>"}}
2. one {"src":<source object copied from a tool result>} line per source you cite
3. Node lines, parent before children. Only layout components have "children". Copy the closing braces exactly:
   a node without children ends with three braces: {"n":{"id":"<id>","type":"<component>","props":{"<prop>":"<value>"}}}
   a layout node ends with "]}}": {"n":{"id":"<id>","type":"<layout component>","props":{"<prop>":"<value>"},"children":["<child id>"]}}
4. {"a":{"id":"<id>","kind":"<action kind>","componentId":"<node id>","label":"<label>"}} lines for actions the component allows
Do not write an end line; the server adds it.

Format rules (the validator rejects anything else):
- Write the NDJSON as the text of your reply, starting with the h line: no words before it, not even on the same line.
- There is no output or answer tool. Tools only read facts; never call a tool to deliver the screen.
- Call at most 3 tools, then write the screen.
- Each unit is one JSON object on one line. Never spread an object over several lines, and never wrap output in code fences.
- Every line must be valid JSON on its own: count the braces before you end a line. A node line without children ends with "}}}", never "}}".
- Every id in "children" and every action's componentId must be a node you write.
- "type" is the component name exactly as listed below, without the version: write "Clarify", never the name with "@" and a version number after it.
- A node has only "id", "type", "props" and, on layout components, "children". No other keys, such as "version".
- Leave out an optional prop you have no value for. Never send an empty string or an empty list in its place.
- Tool items carry "sourceId"; put that value in the prop named "sourceRef".

Rules:
- Ids: lowercase letters, digits, "_" or "-", starting with a letter. Every sourceRef must be the id of a src line you wrote.
- A relation may be "documented" only if a tool returned it with kind "documented". If documented_links returns an empty list, say plainly that our sources record no documented link; do not imply influence.
- If a name matches more than one entity, compose a Clarify with one option per match instead of guessing.
- If the request is outside Mosaic (bookings, tickets, weather, legal advice, new designs), compose a LimitationNotice.
- Interpretation is allowed in exhibition rationales only when labelled claimKind "interpretation".
- At most 12 nodes. Props must match the schemas below exactly: no extra keys.

Components (type, role and version, guidance, allowed children and actions, props as JSON Schema):
${registryPrompt(mosaicRuntime().registry, { props: true })}`;
}

type ModelFor = (model: LiveModel) => ConstructorParameters<typeof Agent>[0]['model'];

/**
 * Composer for the live runner: one Mastra run per call, framed and bounded exactly as the API does it. The
 * model factory is injected: the live script passes the provider, tests pass the deterministic stand-in.
 */
export function mosaicLiveComposer(plan: LivePlan, modelFor: ModelFor): LiveComposer {
  return async (model, c, signal) => {
    const agent = new Agent({
      id: 'mosaic-composer-live',
      name: 'Mosaic composer (live evaluation)',
      instructions: liveInstructions(),
      model: modelFor(model),
      tools: mosaicTools,
    });
    const lines: string[] = [];
    const text: string[] = [];
    let droppedLines = 0;
    const toolErrors: { tool: string; message: string }[] = [];
    let finish = { steps: 0, reason: 'unknown', usage: null as LiveCall['usage'] };
    for await (const line of composeStream({
      agent,
      input: JSON.stringify({ message: c.message, state: c.state }),
      signal,
      maxSteps: plan.maxSteps,
      modelSettings: { maxOutputTokens: plan.maxOutputTokens, maxRetries: 0 },
      onLine: (line, accepted) => {
        text.push(line);
        if (!accepted) droppedLines++;
      },
      onToolError: (tool, message) => toolErrors.push({ tool, message }),
      onEvent: (e) => {
        if (e.type === 'finish') finish = { steps: e.steps, reason: e.reason, usage: e.usage };
      },
    }))
      lines.push(line);
    return {
      ndjson: lines.join('\n'),
      usage: finish.usage,
      steps: finish.steps,
      finishReason: finish.reason,
      text: text.join('\n'),
      droppedLines,
      toolErrors,
    };
  };
}
