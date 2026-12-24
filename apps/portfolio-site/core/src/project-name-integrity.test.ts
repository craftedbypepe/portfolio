// F-02/F-05/F-12: a known project slug must carry its exact recorded canonical name (no aliases) in ProjectLauncher
// and ProjectComparison. Unknown slugs keep the unknown_project diagnostic and skip the name check.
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
    intent: { label: 'project-name-integrity', confidence: 'high' },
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
type Row = { slug: string; name?: string };
const launcher = (rows: Row[]) =>
  spec({
    id: 'p',
    type: 'ProjectLauncher',
    props: {
      title: 'Projects',
      projects: rows.map(({ slug, name }) => {
        const p = project(slug);
        return {
          slug,
          name: name ?? p.name,
          summary: p.summary,
          status: p.status,
          demoState: p.demoState,
          sourceRef: p.sourceId,
        };
      }),
    },
  });
const comparison = (rows: Row[]) =>
  spec({
    id: 'c',
    type: 'ProjectComparison',
    props: {
      title: 'Compare',
      projects: rows.map(({ slug, name }) => {
        const p = project(slug);
        return {
          slug,
          name: name ?? p.name,
          focus: p.focus,
          status: p.status,
          demoState: p.demoState,
          sourceRef: p.sourceId,
        };
      }),
    },
  });
const mismatches = (s: UISpec) => issues(s).filter((i) => i.code === 'project_name_mismatch');

describe('project name integrity (F-02/F-05/F-12)', () => {
  it('accepts canonical names in launcher and comparison', () => {
    expect(issues(launcher([{ slug: 'mosaic' }]))).toEqual([]);
    expect(issues(comparison([{ slug: 'mosaic' }, { slug: 'atelier' }]))).toEqual([]);
  });
  it('rejects swapped actual names between two known projects, in both components', () => {
    const rows = [
      { slug: 'mosaic', name: project('atelier').name },
      { slug: 'atelier', name: project('mosaic').name },
    ];
    for (const s of [launcher(rows), comparison(rows)]) {
      expect(issues(s).map((i) => i.code)).toEqual([
        'project_name_mismatch',
        'project_name_mismatch',
      ]);
      expect(mismatches(s).map((i) => i.path.replace(/^.*(projects)/, '$1'))).toEqual([
        'projects.0.name',
        'projects.1.name',
      ]);
    }
  });
  it('rejects a fabricated launcher name', () => {
    const s = launcher([{ slug: 'atria', name: 'Atria Pro Max' }]);
    expect(issues(s).map((i) => i.code)).toEqual(['project_name_mismatch']);
    expect(mismatches(s)[0]!.path).toContain('projects.0.name');
  });
  it('rejects a name-only mutation with otherwise valid slug and source (no aliases, exact match)', () => {
    for (const name of ['mosaic', 'Mosaic ', 'MOSAIC']) {
      const s = comparison([{ slug: 'habitat' }, { slug: 'mosaic', name }]);
      expect(issues(s).map((i) => i.code)).toEqual(['project_name_mismatch']);
      expect(mismatches(s)[0]!.path).toContain('projects.1.name');
    }
  });
  it('keeps the unknown_project diagnostic and skips the name check for unknown slugs', () => {
    const base = project('mosaic');
    const s = spec({
      id: 'p',
      type: 'ProjectLauncher',
      props: {
        title: 'Projects',
        projects: [
          {
            slug: 'ghost',
            name: 'Whatever',
            summary: base.summary,
            status: base.status,
            demoState: base.demoState,
            sourceRef: base.sourceId,
          },
        ],
      },
    });
    expect(issues(s).map((i) => i.code)).toEqual(['unknown_project']);
  });
});
