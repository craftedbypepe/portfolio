// F-05/F-17: a project may be selected at most once in ProjectLauncher and ProjectComparison. Duplicates are reported
// at the repeated row's slug path; known/unknown, demo state and source checks are unchanged.
import type { UINode, UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, portfolioSiteRuntime, toSource } from './domain.js';

const runtime = portfolioSiteRuntime();
const project = (slug: string) => FACTS.projects.find((p) => p.slug === slug)!;

const spec = (node: UINode): UISpec => {
  const refs = new Set(JSON.stringify(node).match(/src_[a-z0-9_]+/g) ?? []);
  return {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'project-membership', confidence: 'high' },
    root: node.id,
    nodes: [node],
    sources: [...refs].map(toSource),
    actions: [],
  };
};
const issues = (s: UISpec) => {
  const r = runtime.validate(s);
  return r.ok ? [] : r.issues.map((i) => ({ code: i.code, path: i.path }));
};
const launcher = (slugs: string[]) =>
  spec({
    id: 'p',
    type: 'ProjectLauncher',
    props: {
      title: 'Projects',
      projects: slugs.map((slug) => {
        const p = project(slug);
        return {
          slug,
          name: p.name,
          summary: p.summary,
          status: p.status,
          demoState: p.demoState,
          sourceRef: p.sourceId,
        };
      }),
    },
  });
const comparison = (slugs: string[]) =>
  spec({
    id: 'c',
    type: 'ProjectComparison',
    props: {
      title: 'Compare',
      projects: slugs.map((slug) => {
        const p = project(slug);
        return {
          slug,
          name: p.name,
          focus: p.focus,
          status: p.status,
          demoState: p.demoState,
          sourceRef: p.sourceId,
        };
      }),
    },
  });
const duplicates = (s: UISpec) => issues(s).filter((i) => i.code === 'duplicate_project');

describe('project membership (F-05/F-17)', () => {
  it('accepts a single unique launcher project', () => {
    expect(issues(launcher(['mosaic']))).toEqual([]);
  });
  it('accepts distinct 2 and 4 project comparisons', () => {
    expect(issues(comparison(['mosaic', 'atelier']))).toEqual([]);
    expect(issues(comparison(['mosaic', 'atelier', 'atria', 'habitat']))).toEqual([]);
  });
  it('rejects a duplicate launcher row at the repeated slug path', () => {
    const s = launcher(['mosaic', 'mosaic']);
    expect(issues(s).map((i) => i.code)).toEqual(['duplicate_project']);
    expect(duplicates(s)[0]!.path).toContain('projects.1.slug');
  });
  it('rejects identical known comparison slugs', () => {
    const s = comparison(['atelier', 'atelier']);
    expect(issues(s).map((i) => i.code)).toEqual(['duplicate_project']);
    expect(duplicates(s)[0]!.path).toContain('projects.1.slug');
  });
  it('rejects nonadjacent duplicates in 3 and 4 project comparisons', () => {
    const three = duplicates(comparison(['mosaic', 'atelier', 'mosaic']));
    expect(three.map((i) => i.path.slice(-15))).toEqual(['projects.2.slug']);
    const four = duplicates(comparison(['atria', 'mosaic', 'habitat', 'atria']));
    expect(four.map((i) => i.path.slice(-15))).toEqual(['projects.3.slug']);
  });
});
