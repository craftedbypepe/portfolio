// Shared kit for Stage B live-evaluation harnesses (SIE-151). A project supplies its fact tools, registry,
// product context and domain rules; this file supplies the parts every project shares: tool wrappers that attach
// citable sources, the prompt frame and format rules learned from the Mosaic pilot, the Mastra composer, and the
// guarded CLI entry. Exported from "@portfolio/agent/live" so the deployed apps never bundle it.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import {
  LivePlanSchema,
  runLiveSuite,
  type LiveCall,
  type LiveComposer,
  type LiveModel,
  type LivePlan,
} from '@portfolio/evals';
import { registryPrompt, type Registry, type Source } from '@portfolio/genui';
import type { z } from 'zod';
import { composeStream } from './compose.js';
import { liveModel } from './provider.js';

/** A deterministic domain tool: validated input, a result built only from the project's fact set. */
export interface FactTool {
  input: z.ZodType;
  run: (input: never) => unknown;
}

const sourceIds = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => sourceIds(x, out));
  else if (v && typeof v === 'object') {
    const id = (v as { sourceId?: unknown }).sourceId;
    if (typeof id === 'string') out.add(id);
    // Nested records (e.g. a vehicle's measurements) carry their own sources.
    for (const x of Object.values(v)) if (x && typeof x === 'object') sourceIds(x, out);
  }
  return out;
};

/** Attaches the source records a result rests on, in the exact shape a `src` unit needs. */
export const withSources = (
  result: unknown,
  toSource: (sourceId: string) => Source,
): { result: unknown; sources: Source[] } => ({
  result,
  sources: [...sourceIds(result)].map(toSource),
});

/** Mastra tools over a project's fact tools. Descriptions are required: the model chooses tools by them. */
export function factTools<K extends string>(
  tools: Record<K, FactTool>,
  descriptions: Record<K, string>,
  toSource: (sourceId: string) => Source,
) {
  return Object.fromEntries(
    (Object.keys(tools) as K[]).map((id) => [
      id,
      createTool({
        id,
        description: descriptions[id],
        inputSchema: tools[id].input,
        execute: async (input) =>
          withSources((tools[id].run as (i: unknown) => unknown)(input), toSource),
      }),
    ]),
  );
}

export interface LiveContext {
  /** One sentence: what the product is, e.g. "Atelier, an automotive design explorer". */
  product: string;
  /** How to read the session state the composer receives. */
  state: string;
  /** Domain rules, one per line, added after the shared rules. */
  rules: readonly string[];
  /** Examples of requests outside the product, for the LimitationNotice rule. */
  outOfScope: string;
  registry: Registry;
}

/**
 * The prompt frame shared by every project. The format rules come from the Mosaic pilot (2026-12-06): bare
 * component types, one object per line, no extra node keys, no empty optional props, sourceId → sourceRef.
 */
export function liveInstructions(ctx: LiveContext): string {
  return `You compose one screen of ${ctx.product}, as NDJSON for a validating renderer.

Input: a JSON object {"message": the user's request, "state": session state}. ${ctx.state}

Facts: call the tools first. Use only facts the tools returned in this conversation. Never add names, dates, numbers, credits or relationships from memory. Each tool result has "sources": copy the ones you rely on verbatim into src lines.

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
- If a name matches more than one entity and the choice changes the answer, compose a Clarify with one option per match instead of guessing.
- If the request is outside the product (${ctx.outOfScope}), compose a LimitationNotice.
${ctx.rules.map((r) => `- ${r}`).join('\n')}
- At most 12 nodes. Props must match the schemas below exactly: no extra keys.

Components (type, role and version, guidance, allowed children and actions, props as JSON Schema):
${registryPrompt(ctx.registry, { props: true })}`;
}

type ModelFor = (model: LiveModel) => ConstructorParameters<typeof Agent>[0]['model'];

/**
 * Composer for the live runner: one Mastra run per call, framed and bounded as the APIs do it. The model
 * factory is injected: live scripts pass the provider, tests pass a scripted model.
 */
export function liveComposer(opts: {
  id: string;
  instructions: string;
  tools: ReturnType<typeof factTools>;
  modelFor: ModelFor;
}): (plan: LivePlan) => LiveComposer {
  return (plan) => async (model, c, signal) => {
    const agent = new Agent({
      id: opts.id,
      name: `${opts.id} (live evaluation)`,
      instructions: opts.instructions,
      model: opts.modelFor(model),
      tools: opts.tools,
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
      onLine: (l, accepted) => {
        text.push(l);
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

/** Fact-set version as plans record it: `facts-sha256-<first 12 hex>`. */
export const factsVersion = (factsFile: string): string =>
  `facts-sha256-${createHash('sha256').update(readFileSync(factsFile)).digest('hex').slice(0, 12)}`;

/**
 * CLI entry for a project's `eval:live` script. Dry run by default; refuses when the plan was written for a
 * different prompt or fact set; a live run needs --live, --confirm <planId> and ANTHROPIC_API_KEY in the
 * owner's own shell. Returns the exit code.
 */
export async function liveEvalMain(opts: {
  /** Folder holding the plan and the runs/ results folder. */
  evalsDir: string;
  planFile: string;
  factsFile: string;
  promptVersion: string;
  registry: Registry;
  allowedSources: ReadonlySet<string>;
  composer: (modelFor: ModelFor) => (plan: LivePlan) => LiveComposer;
  argv: readonly string[];
  forecastCallsPerModel?: number;
}): Promise<number> {
  const plan = LivePlanSchema.parse(JSON.parse(readFileSync(opts.planFile, 'utf8')));
  if (
    plan.promptVersion !== opts.promptVersion ||
    plan.fixtureVersion !== factsVersion(opts.factsFile)
  ) {
    console.error(
      'Refused: the plan does not match the current prompt version or fact set. Nothing was called.',
    );
    return 2;
  }
  return runLiveSuite({
    planFile: opts.planFile,
    resultsDir: join(opts.evalsDir, 'runs'),
    registry: opts.registry,
    allowedSources: opts.allowedSources,
    composer: opts.composer((model) => liveModel(model, process.env['ANTHROPIC_API_KEY'] ?? '')),
    keyEnv: 'ANTHROPIC_API_KEY',
    commit: execSync('git rev-parse --short HEAD').toString().trim(),
    argv: opts.argv,
    ...(opts.forecastCallsPerModel ? { forecastCallsPerModel: opts.forecastCallsPerModel } : {}),
  });
}
