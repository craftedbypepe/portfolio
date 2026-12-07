// The shared live-harness kit at $0: scripted models only, no provider, no key.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LivePlanSchema, runLive } from '@portfolio/evals';
import { createRuntime, toNdjson, type Source, type UISpec } from '@portfolio/genui';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { factTools, factsVersion, liveComposer, liveEvalMain, liveInstructions } from './live.js';
import { scriptedModel } from './testing.js';

const { registry } = createRuntime();
const source: Source = {
  id: 'src_fx_chair',
  tool: 'test_facts',
  title: 'Fixture: chair record (unverified)',
  retrievedAt: '2026-12-01T00:00:00Z',
  trust: 'tool_fact',
  availability: 'available',
};
const tools = factTools(
  {
    get_chair: {
      input: z.strictObject({ id: z.string() }),
      run: ({ id }: { id: string }) => ({ id, title: 'A chair', sourceId: 'src_fx_chair' }),
    },
  },
  { get_chair: 'One chair by id.' },
  () => source,
);
const ctx = {
  product: 'Test, a chair explorer',
  state: 'state.focus is the chair in view.',
  rules: ['A chair is never called a sofa.'],
  outOfScope: 'buying chairs',
  registry,
};

const spec: UISpec = {
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision: 1,
  intent: { label: 'understand', confidence: 'high' },
  root: 'root',
  nodes: [{ id: 'root', type: 'Card', props: { title: 'A chair', sourceRef: 'src_fx_chair' } }],
  sources: [source],
  actions: [],
};
const plan = LivePlanSchema.parse({
  planId: 'kit-test',
  project: 'test',
  approval: { by: 'Owner', on: '2026-12-06', ref: 'SIE-151' },
  models: ['claude-haiku-5-5'],
  runsPerCase: 1,
  ceilingUsd: 1,
  maxSteps: 3,
  maxInputTokensPerStep: 4_000,
  maxOutputTokens: 1_000,
  promptVersion: 'test-v1',
  fixtureVersion: 'facts-v1',
  cases: [
    {
      caseId: 'TST-L-01',
      intent: 'understand',
      stratum: 'positive',
      message: 'Tell me about the chair',
      state: {},
      expected: { behavior: 'A card about the chair', anyOfTypes: ['Card'] },
    },
  ],
});

describe('live-harness kit', () => {
  it('fact tools attach the sources their result rests on, including nested ones', async () => {
    const out = (await (
      tools['get_chair'] as unknown as { execute: (i: unknown, c: unknown) => Promise<unknown> }
    ).execute({ id: 'c1' }, {})) as { sources: Source[] };
    expect(out.sources).toEqual([source]);
  });

  it('the prompt carries the shared format rules, the domain rules and bare component types', () => {
    const p = liveInstructions(ctx);
    expect(p).toContain('You compose one screen of Test, a chair explorer');
    expect(p).toContain('- A chair is never called a sofa.');
    expect(p).toContain('(buying chairs)');
    expect(p).toContain('No other keys, such as "version"');
    expect(p).toContain('There is no output or answer tool');
    expect(p).toContain('Call at most 3 tools');
    expect(p).toContain('- Card (primary, version');
    expect(p).not.toMatch(/\b[A-Z][A-Za-z]+@\d/);
  });

  it('every example line in the prompt is valid JSON, and a leaf node ends with three braces (2026-12-07)', () => {
    // Step 2: leaf node lines one brace short were the most common failure in every project.
    const p = liveInstructions(ctx);
    const examples = p.match(/\{"(?:h|n|a)":.*\}/g) ?? [];
    expect(examples.length).toBeGreaterThanOrEqual(4);
    for (const e of examples) expect(() => JSON.parse(e)).not.toThrow();
    expect(p).toContain('{"n":{"id":"<id>","type":"<component>","props":{"<prop>":"<value>"}}}');
    expect(p).toContain('never "}}"');
  });

  it('the composer runs tools, keeps what the model wrote and scores through the live runner', async () => {
    const answer = 'Here it is:\n' + toNdjson(spec).replace(/\{"end":true\}\n?$/, '');
    const composer = liveComposer({
      id: 'kit-test',
      instructions: liveInstructions(ctx),
      tools,
      modelFor: () =>
        scriptedModel([
          { toolCalls: [{ name: 'get_chair', input: { id: 'c1' } }] },
          { text: answer },
        ]).model,
    });
    const report = await runLive({
      plan,
      registry,
      composer: composer(plan),
      allowedSources: new Set(['src_fx_chair']),
      commit: 'test',
    });
    const row = report.rows[0]!;
    expect(row).toMatchObject({ outcome: 'pass', pass: true, steps: 2 });
    expect(row.diagnostics.droppedLines).toBe(1);
    expect(row.output.text).toContain('Here it is:');
  });

  it('the CLI refuses a plan written for another prompt or fact set, and calls nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-'));
    const factsFile = join(dir, 'facts.json');
    const planFile = join(dir, 'plan.json');
    writeFileSync(factsFile, '{"facts":[]}');
    writeFileSync(planFile, JSON.stringify({ ...plan, fixtureVersion: factsVersion(factsFile) }));
    const composer = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const main = (promptVersion: string) =>
      liveEvalMain({
        evalsDir: dir,
        planFile,
        factsFile,
        promptVersion,
        registry,
        allowedSources: new Set(),
        composer,
        argv: [],
      });
    expect(await main('test-v2')).toBe(2);
    expect(await main('test-v1')).toBe(0); // dry run
    expect(composer).toHaveBeenCalledTimes(1); // built, never called: the dry run makes no call
  });
});
