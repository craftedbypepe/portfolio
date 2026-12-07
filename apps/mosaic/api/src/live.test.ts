// The live composer path at $0: the approved pilot plan runs through Mastra, the real tools, composeStream and
// the live scorer, with the deterministic stand-in in place of the provider. Nothing here is reported as live.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LivePlanSchema, runLive } from '@portfolio/evals';
import { FACTS, mosaicRuntime } from '@portfolio/mosaic-core';
import { describe, expect, it } from 'vitest';
import { LIVE_PROMPT_VERSION, liveInstructions, mosaicLiveComposer } from './live.js';
import { standInComposer } from './stand-in.js';
import { withSources } from './tools.js';

const plan = LivePlanSchema.parse(
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, '..', '..', 'core', 'evals', 'live', 'mosaic-pilot.plan.json'),
      'utf8',
    ),
  ),
);

describe('Mosaic live composer (stand-in model, $0)', () => {
  const planAt = (name: string) =>
    LivePlanSchema.parse(
      JSON.parse(
        readFileSync(join(import.meta.dirname, '..', '..', 'core', 'evals', 'live', name), 'utf8'),
      ),
    );

  it('the step-2 plan stays as run: prompt v3, the pilot cases, a $1.65 share of the $10 ceiling', () => {
    const step2 = planAt('mosaic-step2.plan.json');
    expect(step2.promptVersion).toBe('mosaic-compose-live-v3');
    expect(step2.cases).toEqual(plan.cases);
    expect(step2.ceilingUsd).toBe(1.65);
  });

  it('the format-check plan is on the current prompt, Sonnet only, with the pilot cases and a $1.50 ceiling', () => {
    const fmt = planAt('mosaic-format.plan.json');
    expect(fmt.planId).toBe('mosaic-format-2026-12');
    expect(fmt.promptVersion).toBe(LIVE_PROMPT_VERSION);
    expect(fmt.approval).toMatchObject({ on: '2026-12-07', ref: 'SIE-151' });
    expect(fmt.models).toEqual(['claude-sonnet-5-5']);
    expect(fmt.cases).toEqual(plan.cases);
    expect(fmt.ceilingUsd).toBe(1.5);
  });

  it('every example line in the prompt is valid JSON, and a leaf node ends with three braces (2026-12-07)', () => {
    const examples = liveInstructions().match(/\{"(?:h|n|a)":.*\}/g) ?? [];
    expect(examples.length).toBeGreaterThanOrEqual(4);
    for (const e of examples) expect(() => JSON.parse(e)).not.toThrow();
    expect(liveInstructions()).toContain(
      '{"n":{"id":"<id>","type":"<component>","props":{"<prop>":"<value>"}}}',
    );
  });

  it('the prompt carries the re-pilot fixes (2026-12-06)', () => {
    const p = liveInstructions();
    expect(p).toContain('There is no output or answer tool');
    expect(p).toContain('Call at most 3 tools');
    expect(p).toContain('no words before it, not even on the same line');
    expect(p).toContain('at most 60 characters');
  });

  it('the pilot plan is 5 cases, 2 of them negative, on the approved pair', () => {
    expect(plan.cases).toHaveLength(5);
    expect(plan.cases.filter((c) => c.stratum === 'negative')).toHaveLength(2);
    expect(plan.models).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(plan.ceilingUsd).toBe(2);
  });

  it('every pilot case can be met: the stand-in passes all five through the live path', async () => {
    const report = await runLive({
      plan: { ...plan, models: ['claude-haiku-5-5'], runsPerCase: 1 },
      registry: mosaicRuntime().registry,
      composer: mosaicLiveComposer(plan, () => standInComposer()),
      allowedSources: new Set(FACTS.sources.map((s) => s.id)),
      commit: 'test',
    });
    for (const r of report.rows)
      expect({ id: r.caseId, problems: r.problems }).toEqual({ id: r.caseId, problems: [] });
    expect(report.rows.map((r) => r.outcome)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass']);
  });

  it('a documented Breuer–Yanagi link would fail MOS-L-05', () => {
    const pattern = new RegExp(plan.cases[4]!.expected.forbiddenPatterns[0]!, 'i');
    const invented = {
      from: 'Marcel Breuer',
      to: 'Sori Yanagi',
      label: 'influenced',
      kind: 'documented',
    };
    const real = {
      from: 'Charlotte Perriand',
      to: 'Sori Yanagi',
      label: 'worked with',
      kind: 'documented',
    };
    expect(pattern.test(JSON.stringify([invented]))).toBe(true);
    expect(pattern.test(JSON.stringify([real]))).toBe(false);
  });

  it('tool results carry citable sources, and the prompt carries the prop schemas', () => {
    const out = withSources([{ id: 'w', sourceId: 'src_fx_works' }]);
    expect(out.sources).toMatchObject([{ id: 'src_fx_works', trust: 'tool_fact' }]);
    expect(liveInstructions()).toContain('- ExhibitionBoard (primary, version 0.1.0):');
    expect(liveInstructions()).toContain('"claimKind"');
  });

  it('the prompt never shows a type in a form the validator rejects (pilot finding, 2026-12-06)', () => {
    // A model that copies "Clarify@1.0.0" as a type, or adds a "version" key, loses every node.
    expect(liveInstructions()).not.toMatch(/\b[A-Z][A-Za-z]+@\d/);
    expect(liveInstructions()).toContain('without the version');
    expect(liveInstructions()).toContain('No other keys, such as "version"');
  });
});
