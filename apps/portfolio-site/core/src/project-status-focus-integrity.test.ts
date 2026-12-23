// F-02/F-05/F-12/F-17: a known project slug must carry its exact recorded status in ProjectLauncher and
// ProjectComparison, and its exact recorded focus in ProjectComparison. Summary and note stay free-form.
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
    intent: { label: 'project-status-focus-integrity', confidence: 'high' },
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
const short = (path: string) => path.replace(/^.*(projects)/, '$1');
type Row = { slug: string; status?: string; focus?: string; summary?: string };
const launcher = (rows: Row[]) =>
  spec({
    id: 'p',
    type: 'ProjectLauncher',
    props: {
      title: 'Projects',
      projects: rows.map(({ slug, status, summary }) => {
        const p = project(slug);
        return {
          slug,
          name: p.name,
          summary: summary ?? p.summary,
          status: status ?? p.status,
          demoState: p.demoState,
          sourceRef: p.sourceId,
        };
      }),
    },
  });
const comparison = (rows: Row[], note?: string) =>
  spec({
    id: 'c',
    type: 'ProjectComparison',
    props: {
      title: 'Compare',
      projects: rows.map(({ slug, status, focus }) => {
        const p = project(slug);
        return {
          slug,
          name: p.name,
          focus: focus ?? p.focus,
          status: status ?? p.status,
          demoState: p.demoState,
          sourceRef: p.sourceId,
        };
      }),
      ...(note !== undefined ? { note } : {}),
    },
  });

describe('project status and focus integrity (F-02/F-05/F-12/F-17)', () => {
  it('accepts every recorded FACTS row, valid subsets and order', () => {
    for (const p of FACTS.projects) expect(issues(launcher([{ slug: p.slug }]))).toEqual([]);
    const slugs = FACTS.projects.map((p) => ({ slug: p.slug }));
    expect(issues(launcher(slugs.slice(0, 6)))).toEqual([]);
    expect(issues(launcher([...slugs].reverse().slice(0, 6)))).toEqual([]);
    expect(issues(comparison(slugs.slice(0, 2)))).toEqual([]);
    expect(issues(comparison([...slugs].reverse().slice(0, 4)))).toEqual([]);
  });
  it('keeps summary and note free-form', () => {
    expect(
      issues(launcher([{ slug: 'mosaic', summary: 'A completely different summary.' }])),
    ).toEqual([]);
    expect(issues(comparison([{ slug: 'mosaic' }, { slug: 'atelier' }], 'Any note.'))).toEqual([]);
  });
  it('rejects a forged status in the launcher with an indexed path', () => {
    const s = launcher([{ slug: 'habitat' }, { slug: 'mosaic', status: 'Shipped to production' }]);
    const found = issues(s);
    expect(found.map((i) => i.code)).toEqual(['project_status_mismatch']);
    expect(short(found[0]!.path)).toBe('projects.1.status');
  });
  it('rejects a forged status in the comparison with an indexed path', () => {
    const s = comparison([
      { slug: 'mosaic', status: `${project('mosaic').status} ` },
      { slug: 'atelier' },
    ]);
    const found = issues(s);
    expect(found.map((i) => i.code)).toEqual(['project_status_mismatch']);
    expect(short(found[0]!.path)).toBe('projects.0.status');
  });
  it('rejects wrong focus in the comparison', () => {
    const s = comparison([{ slug: 'mosaic' }, { slug: 'atelier', focus: 'Invented focus' }]);
    const found = issues(s);
    expect(found.map((i) => i.code)).toEqual(['project_focus_mismatch']);
    expect(short(found[0]!.path)).toBe('projects.1.focus');
  });
  it('rejects swapped status and focus between known projects, in order', () => {
    const a = project('mosaic');
    const b = project('atelier');
    const rows = [
      { slug: 'mosaic', status: b.status, focus: b.focus },
      { slug: 'atelier', status: a.status, focus: a.focus },
    ];
    const found = issues(comparison(rows));
    const expected = [
      ...(a.status !== b.status
        ? [
            { code: 'project_status_mismatch', path: 'projects.0.status' },
            { code: 'project_status_mismatch', path: 'projects.1.status' },
          ]
        : []),
      ...(a.focus !== b.focus
        ? [
            { code: 'project_focus_mismatch', path: 'projects.0.focus' },
            { code: 'project_focus_mismatch', path: 'projects.1.focus' },
          ]
        : []),
    ];
    expect(expected.length).toBeGreaterThan(0);
    expect(found.map((i) => ({ code: i.code, path: short(i.path) })).sort(byKey)).toEqual(
      expected.sort(byKey),
    );
  });
  it('skips status and focus checks for unknown slugs', () => {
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
            status: 'Anything',
            demoState: base.demoState,
            sourceRef: base.sourceId,
          },
        ],
      },
    });
    expect(issues(s).map((i) => i.code)).toEqual(['unknown_project']);
  });
});
const byKey = (x: { code: string; path: string }, y: { code: string; path: string }) =>
  `${x.code}${x.path}`.localeCompare(`${y.code}${y.path}`);
