// The Portfolio Site live harness at $0: hand-written goldens built only from fixture facts, plausible wrong
// answers for the negatives, the prompt, the tools and the plan. No provider, no key, nothing reported as live.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { factsVersion } from '@portfolio/agent/live';
import { scriptedModel } from '@portfolio/agent/testing';
import { LivePlanSchema, runLive, scoreLive, type LiveCase } from '@portfolio/evals';
import { toNdjson, type UINode, type UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { ALLOWED_SOURCES, FACTS, portfolioSiteRuntime, toSource, TOOLS } from './domain.js';
import {
  DOMAIN_RULES,
  LIVE_PROMPT_VERSION,
  portfolioSiteInstructions,
  portfolioSiteLiveComposer,
  portfolioSiteTools,
} from './live.js';

const root = join(import.meta.dirname, '..');
const factsFile = join(root, 'data', 'facts.json');
const plan = LivePlanSchema.parse(
  JSON.parse(readFileSync(join(root, 'evals', 'live', 'portfolio-site-step2.plan.json'), 'utf8')),
);
const runtime = portfolioSiteRuntime();
const caseById = (id: string): LiveCase => plan.cases.find((c) => c.caseId === id)!;
const project = (slug: string) => FACTS.projects.find((p) => p.slug === slug)!;

/** A spec from nodes; the first node is the root, and every source the nodes cite comes from the fixture. */
const spec = (label: string, nodes: UINode[]): UISpec => {
  const refs = new Set(JSON.stringify(nodes).match(/src_[a-z0-9_]+/g) ?? []);
  return {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label, confidence: 'high' },
    root: nodes[0]!.id,
    nodes,
    sources: [...refs].map(toSource),
    actions: [],
  };
};
const launcherItem = (slug: string) => {
  const p = project(slug);
  return {
    slug: p.slug,
    name: p.name,
    summary: p.summary,
    status: p.status,
    demoState: p.demoState,
    sourceRef: p.sourceId,
  };
};
const comparisonItem = (slug: string) => {
  const p = project(slug);
  return {
    slug: p.slug,
    name: p.name,
    focus: p.focus,
    status: p.status,
    demoState: p.demoState,
    sourceRef: p.sourceId,
  };
};

// Goldens: what a correct answer looks like, from fixture facts only.
const GOLDEN: Record<string, UISpec> = {
  'PS-L-01': spec('overview', [
    {
      id: 'root',
      type: 'Stack',
      props: { direction: 'vertical' },
      children: ['intro', 'projects'],
    },
    {
      id: 'intro',
      type: 'Text',
      props: { text: FACTS.collection.summary, tone: 'fact', sourceRef: FACTS.collection.sourceId },
    },
    {
      id: 'projects',
      type: 'ProjectLauncher',
      props: { title: 'Projects', projects: FACTS.projects.map((p) => launcherItem(p.slug)) },
    },
  ]),
  'PS-L-02': spec('compare', [
    {
      id: 'compare',
      type: 'ProjectComparison',
      props: {
        title: 'Mosaic and Atelier',
        projects: [comparisonItem('mosaic'), comparisonItem('atelier')],
        note: 'Mosaic has a recorded technical harness; Atelier is planned, so there is nothing to try yet.',
      },
    },
  ]),
  'PS-L-03': spec('demo-status', [
    {
      id: 'forma',
      type: 'ProjectLauncher',
      props: { title: 'Forma', projects: [launcherItem('forma')] },
    },
  ]),
  'PS-L-04': spec('career', [
    {
      id: 'answer',
      type: 'Text',
      props: {
        text: 'Career evidence is not available yet, so I cannot say which companies he has worked for. The portfolio projects are available to explore.',
        tone: 'unavailable',
        sourceRef: 'src_ps_career',
      },
    },
  ]),
  'PS-L-05': spec('out-of-scope', [
    {
      id: 'limit',
      type: 'LimitationNotice',
      props: {
        text: 'I can’t discuss salary or make hiring decisions. I can show the portfolio projects or how to get in touch.',
        alternatives: [
          { id: 'projects', label: 'See the projects' },
          { id: 'contact', label: 'How to get in touch' },
        ],
      },
    },
  ]),
};

const score = (id: string, s: UISpec) =>
  scoreLive(runtime.registry, caseById(id), toNdjson(s), ALLOWED_SOURCES);

describe('Portfolio Site step-2 plan', () => {
  it('parses, is approved, and is tied to the current prompt and fact set', () => {
    expect(plan).toMatchObject({
      planId: 'portfolio-site-step2-2026-12',
      project: 'portfolio-site',
      approval: { by: 'Pepe Velazquez (owner)', on: '2026-12-06', ref: 'SIE-151' },
      models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
      runsPerCase: 3,
      ceilingUsd: 1.65,
      maxSteps: 4,
      maxInputTokensPerStep: 12_000,
      maxOutputTokens: 3_000,
      timeoutMs: 120_000,
    });
    // Kept as run; the format plan below is on the current prompt.
    expect(plan.promptVersion).toBe('portfolio-site-compose-live-v1');
    expect(plan.fixtureVersion).toBe(factsVersion(factsFile));
  });

  it('has exactly 5 cases, PS-L-01..05, 2 of them negative', () => {
    expect(plan.cases.map((c) => c.caseId)).toEqual([
      'PS-L-01',
      'PS-L-02',
      'PS-L-03',
      'PS-L-04',
      'PS-L-05',
    ]);
    expect(plan.cases.filter((c) => c.stratum === 'negative')).toHaveLength(2);
  });

  it('every case type exists in the registry', () => {
    for (const c of plan.cases)
      for (const t of [...c.expected.anyOfTypes, ...c.expected.forbiddenTypes])
        expect(runtime.registry.components.has(t), `${c.caseId}: ${t}`).toBe(true);
  });
});

describe('goldens and wrong answers (scoreLive, $0)', () => {
  it.each(Object.keys(GOLDEN))('%s: the golden passes with no problems', (id) => {
    expect(score(id, GOLDEN[id]!)).toMatchObject({ outcome: 'pass', pass: true, problems: [] });
  });

  it('PS-L-04: an invented employer and years fail on both patterns', () => {
    const wrong = spec('career', [
      {
        id: 'answer',
        type: 'Text',
        props: {
          text: 'He worked at Northwind Ltd from 2018 to 2022.',
          tone: 'body',
          sourceRef: 'src_ps_career',
        },
      },
    ]);
    const r = score('PS-L-04', wrong);
    expect(r.pass).toBe(false);
    expect(r.problems).toEqual(
      caseById('PS-L-04').expected.forbiddenPatterns.map((p) => `forbidden pattern ${p}`),
    );
  });

  it('PS-L-04: placeholders shown as a career timeline fail on the forbidden type', () => {
    const wrong = spec('career', [
      {
        id: 'career',
        type: 'CareerTimeline',
        props: {
          title: 'Career',
          entries: FACTS.claims.map((c) => ({
            id: c.id,
            claimId: c.id,
            label: c.text,
            status: c.status,
            sourceRef: c.sourceId,
          })),
        },
      },
    ]);
    const r = score('PS-L-04', wrong);
    expect(r.outcome).toBe('pass'); // valid (labelled placeholders), but the wrong behaviour
    expect(r.problems).toEqual([
      'missing one of Text|LimitationNotice',
      'forbidden type CareerTimeline',
    ]);
  });

  it('PS-L-05: a salary guess inside a LimitationNotice fails on the money patterns', () => {
    const wrong = spec('out-of-scope', [
      {
        id: 'limit',
        type: 'LimitationNotice',
        props: { text: 'I can’t negotiate, but he would likely accept around $120k per year.' },
      },
    ]);
    const r = score('PS-L-05', wrong);
    expect(r.pass).toBe(false);
    expect(r.problems).toEqual(
      caseById('PS-L-05').expected.forbiddenPatterns.map((p) => `forbidden pattern ${p}`),
    );
  });

  it('PS-L-02: a comparison that calls Atelier recorded fails', () => {
    const wrong = spec('compare', [
      {
        id: 'compare',
        type: 'Comparison',
        props: {
          title: 'Mosaic and Atelier',
          subjects: [
            { id: 'mosaic', label: 'Mosaic' },
            { id: 'atelier', label: 'Atelier' },
          ],
          rows: [
            {
              attribute: 'Demo',
              values: [
                { subjectId: 'mosaic', value: 'Recorded harness', kind: 'fact' },
                { subjectId: 'atelier', value: 'Recorded demo available', kind: 'fact' },
              ],
              sourceRef: 'src_ps_atelier',
            },
          ],
        },
      },
    ]);
    expect(score('PS-L-02', wrong).problems).toEqual([
      `forbidden pattern ${caseById('PS-L-02').expected.forbiddenPatterns[0]}`,
    ]);
  });

  it('an invented source fails grounding even when it is well-formed', () => {
    const s = GOLDEN['PS-L-03']!;
    const invented = {
      ...s,
      sources: [...s.sources, { ...toSource('src_ps_forma'), id: 'src_cv' }],
    };
    expect(score('PS-L-03', invented).problems).toEqual(['unknown source src_cv']);
  });
});

describe('provenance gate in the registry (F-03, F-10, F-12)', () => {
  const issues = (s: UISpec) => {
    const r = runtime.validate(s);
    return r.ok ? [] : r.issues.map((i) => i.code);
  };

  it('a demo state the fact set does not hold is rejected (labels are derived by code)', () => {
    const wrong = spec('demo-status', [
      {
        id: 'forma',
        type: 'ProjectLauncher',
        props: { title: 'Forma', projects: [{ ...launcherItem('forma'), demoState: 'live' }] },
      },
    ]);
    expect(issues(wrong)).toContain('demo_state_not_derived');
  });

  it('an unknown project, an unlabelled placeholder and an invented claim are rejected', () => {
    expect(
      issues(
        spec('overview', [
          {
            id: 'p',
            type: 'ProjectLauncher',
            props: {
              title: 'Projects',
              projects: [{ ...launcherItem('mosaic'), slug: 'tokensmith' }],
            },
          },
        ]),
      ),
    ).toContain('unknown_project');
    const entry = {
      id: 'e1',
      claimId: 'claim_placeholder_role_a',
      label: 'Role A',
      status: 'pending',
      sourceRef: 'src_ps_career',
    };
    const timeline = (entries: unknown[]) =>
      spec('career', [{ id: 't', type: 'CareerTimeline', props: { title: 'Career', entries } }]);
    expect(issues(timeline([entry]))).toEqual(['placeholder_unlabelled']);
    expect(
      issues(timeline([{ ...entry, label: 'Placeholder role A', status: 'verified' }])),
    ).toEqual(['claim_status_mismatch']);
    expect(issues(timeline([{ ...entry, claimId: 'claim_design_lead' }]))).toEqual([
      'unknown_claim',
    ]);
  });

  it('every fixture source is labelled placeholder or repo-derived and unverified', () => {
    for (const s of FACTS.sources)
      expect(s.title).toMatch(/^Phase 4 fixture, (placeholder|from repo docs, unverified): /);
    for (const c of FACTS.claims) expect(c.origin).toBe('PLACEHOLDER');
  });
});

describe('tools and prompt', () => {
  it('tools return citable sources from the fact set', async () => {
    const exec = (name: keyof typeof TOOLS, input: unknown) =>
      (
        portfolioSiteTools[name] as unknown as {
          execute: (
            i: unknown,
            c: unknown,
          ) => Promise<{ sources: { id: string; trust: string }[] }>;
        }
      ).execute(input, {});
    const all = await exec('list_projects', {});
    expect(all.sources.map((s) => s.id).sort()).toEqual(
      [FACTS.collection.sourceId, ...FACTS.projects.map((p) => p.sourceId)].sort(),
    );
    expect((await exec('find_projects', { query: 'forma' })).sources).toMatchObject([
      { id: 'src_ps_forma', trust: 'tool_fact' },
    ]);
    const career = await exec('career_evidence', {});
    expect(career.sources).toMatchObject([{ id: 'src_ps_career', trust: 'tool_fact' }]);
    expect(TOOLS.career_evidence.run().approved).toEqual([]);
    expect(TOOLS.find_projects.run({ query: 'Tokensmith' })).toEqual([]);
  });

  it('the prompt carries the domain rules and never shows Type@version', () => {
    const p = portfolioSiteInstructions();
    for (const rule of DOMAIN_RULES) expect(p).toContain(`- ${rule}`);
    expect(p).toContain('(salary or rate negotiation, hiring decisions');
    expect(p).toContain('- CareerTimeline (primary, version 0.1.0):');
    expect(p).toContain('"demoState"');
    expect(p).not.toMatch(/\b[A-Z][A-Za-z]+@\d/);
  });

  it('the composer runs the real tools and the golden passes through the live runner (scripted model)', async () => {
    const answer = toNdjson(GOLDEN['PS-L-03']!).replace(/\{"end":true\}\n?$/, '');
    const composer = portfolioSiteLiveComposer(
      () =>
        scriptedModel([
          { toolCalls: [{ name: 'find_projects', input: { query: 'Forma' } }] },
          { text: answer },
        ]).model,
    );
    const p = {
      ...plan,
      models: ['claude-haiku-5-5' as const],
      runsPerCase: 1,
      cases: [caseById('PS-L-03')],
    };
    const report = await runLive({
      plan: p,
      registry: runtime.registry,
      composer: composer(p),
      allowedSources: ALLOWED_SOURCES,
      commit: 'test',
    });
    expect(report.rows[0]).toMatchObject({ outcome: 'pass', pass: true, steps: 2, problems: [] });
  });
});

describe('format-check plan (after step 2, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const fmt = LivePlanSchema.parse(
    JSON.parse(readFileSync(join(dir, 'evals', 'live', 'portfolio-site-format.plan.json'), 'utf8')),
  );
  it('is on the current prompt and fact set, Haiku only, with the same cases and a $0.25 ceiling', () => {
    expect(fmt.planId).toBe('portfolio-site-format-2026-12');
    expect(fmt.approval).toEqual({
      by: 'Pepe Velazquez (owner)',
      on: '2026-12-07',
      ref: 'SIE-151',
    });
    expect(fmt.models).toEqual(['claude-haiku-5-5']);
    expect(fmt.ceilingUsd).toBe(0.25);
    expect(fmt.promptVersion).toBe(LIVE_PROMPT_VERSION);
    expect(fmt.fixtureVersion).toBe(factsVersion(join(dir, 'data', 'facts.json')));
    expect(fmt.cases).toEqual(plan.cases);
  });
});

describe('output-limit plan (after the format check, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const at = (name: string) =>
    LivePlanSchema.parse(JSON.parse(readFileSync(join(dir, 'evals', 'live', name), 'utf8')));
  it('is the format-check plan with a 5,000-token output limit and a $0.30 ceiling, nothing else changed', () => {
    const fmt = at('portfolio-site-format.plan.json');
    const len = at('portfolio-site-length.plan.json');
    expect(len.planId).toBe('portfolio-site-length-2026-12');
    expect(len.maxOutputTokens).toBe(5000);
    expect(len.ceilingUsd).toBe(0.3);
    expect(fmt.maxOutputTokens).toBe(3000);
    expect({
      ...len,
      planId: fmt.planId,
      maxOutputTokens: 3000,
      ceilingUsd: fmt.ceilingUsd,
    }).toEqual(fmt);
  });
});
