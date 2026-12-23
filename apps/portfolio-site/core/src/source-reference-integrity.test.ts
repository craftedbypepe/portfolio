// F-03/F-12: a known project or claim must cite its own recorded source, not any other legitimate tool_fact source.
import type { UINode, UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, portfolioSiteRuntime, toSource } from './domain.js';
import type { Source } from '@portfolio/genui';

const runtime = portfolioSiteRuntime();
const project = (slug: string) => FACTS.projects.find((p) => p.slug === slug)!;
const claim = FACTS.claims.find((c) => c.origin === 'PLACEHOLDER')!;

const spec = (nodes: UINode[], extra: Source[] = []): UISpec => {
  const refs = new Set(JSON.stringify(nodes).match(/src_[a-z0-9_]+/g) ?? []);
  const sources = [...refs].map(toSource).map((s) => extra.find((e) => e.id === s.id) ?? s);
  return {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'source-refs', confidence: 'high' },
    root: nodes[0]!.id,
    nodes,
    sources,
    actions: [],
  };
};
const issues = (s: UISpec) => {
  const r = runtime.validate(s);
  return r.ok ? [] : r.issues.map((i) => i.code);
};
const launcher = (slug: string, sourceRef = project(slug).sourceId): UISpec => {
  const p = project(slug);
  return spec([
    {
      id: 'p',
      type: 'ProjectLauncher',
      props: {
        title: 'Projects',
        projects: [
          {
            slug,
            name: p.name,
            summary: p.summary,
            status: p.status,
            demoState: p.demoState,
            sourceRef,
          },
        ],
      },
    },
  ]);
};
const timeline = (sourceRef = claim.sourceId, extra: Source[] = []): UISpec =>
  spec(
    [
      {
        id: 't',
        type: 'CareerTimeline',
        props: {
          title: 'Career',
          entries: [
            {
              id: 'e1',
              claimId: claim.id,
              label: 'Placeholder role A',
              status: claim.status,
              sourceRef,
            },
          ],
        },
      },
    ],
    extra,
  );

describe('exact source references for recorded claims (F-03, F-12)', () => {
  it('accepts a project and a claim citing their own recorded source', () => {
    expect(issues(launcher('mosaic'))).toEqual([]);
    expect(issues(launcher('atelier'))).toEqual([]);
    expect(issues(timeline())).toEqual([]);
  });

  it('rejects swapping the sources of two distinct valid projects', () => {
    expect(project('mosaic').sourceId).not.toBe(project('atelier').sourceId);
    expect(issues(launcher('mosaic', project('atelier').sourceId))).toEqual([
      'project_source_mismatch',
    ]);
    expect(issues(launcher('atelier', project('mosaic').sourceId))).toEqual([
      'project_source_mismatch',
    ]);
  });

  it('rejects a project citing the placeholder career source and a claim citing a project source', () => {
    expect(issues(launcher('mosaic', claim.sourceId))).toEqual(['project_source_mismatch']);
    expect(issues(timeline(project('mosaic').sourceId))).toEqual(['claim_source_mismatch']);
  });

  it('still rejects the correct ref when its source is not a tool_fact', () => {
    const untrusted = (id: string): Source => ({ ...toSource(id), trust: 'retrieved_untrusted' });
    const p = project('mosaic');
    const projectSpec = { ...launcher('mosaic'), sources: [untrusted(p.sourceId)] };
    expect(issues(projectSpec)).toEqual(['project_without_tool_source']);
    expect(issues(timeline(claim.sourceId, [untrusted(claim.sourceId)]))).toEqual([
      'claim_without_tool_source',
    ]);
  });

  it('keeps unknown project and claim rules without adding a source mismatch', () => {
    const unknown = launcher('mosaic');
    (unknown.nodes[0]!.props as { projects: { slug: string }[] }).projects[0]!.slug = 'tokensmith';
    expect(issues(unknown)).toEqual(['unknown_project']);
    const s = timeline();
    (s.nodes[0]!.props as { entries: { claimId: string }[] }).entries[0]!.claimId = 'claim_nope';
    expect(issues(s)).toEqual(['unknown_claim']);
  });
});
