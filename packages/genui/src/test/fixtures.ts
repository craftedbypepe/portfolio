// Hand-written test fixtures for the runtime. Values are illustrative, not verified facts: these tests check
// structure, safety and provenance rules, not truth.
import type { Source, UISpec } from '../spec.js';

export const T = '2026-11-28T10:00:00Z';

export const src = (id: string, overrides: Partial<Source> = {}): Source => ({
  id,
  tool: 'wikidata_entity',
  title: `Source ${id}`,
  retrievedAt: T,
  trust: 'tool_fact',
  availability: 'available',
  ...overrides,
});

const img = (file: string, sourceRef: string) => ({
  url: `https://upload.wikimedia.org/wikipedia/commons/${file}`,
  alt: 'Sample image',
  rightsLabel: 'Public domain (Wikimedia Commons)',
  sourceRef,
});

/** A valid four-block surface: intro text, comparison, gallery and a source reference. */
export const validSpec = (): UISpec => ({
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision: 1,
  intent: { label: 'compare', confidence: 'high' },
  root: 'root',
  nodes: [
    {
      id: 'root',
      type: 'Stack',
      props: { direction: 'vertical' },
      children: ['intro', 'cmp', 'gal', 'ref'],
    },
    {
      id: 'intro',
      type: 'Text',
      props: { text: 'Both pieces use one continuous frame.', tone: 'interpretation' },
    },
    {
      id: 'cmp',
      type: 'Comparison',
      props: {
        title: 'A vs B',
        subjects: [
          { id: 'a', label: 'Subject A' },
          { id: 'b', label: 'Subject B' },
        ],
        rows: [
          {
            attribute: 'Date',
            values: [
              { subjectId: 'a', value: '1925', kind: 'fact' },
              { subjectId: 'b', value: '1954', kind: 'fact' },
            ],
            sourceRef: 'src_dates',
          },
        ],
      },
    },
    {
      id: 'gal',
      type: 'Gallery',
      props: {
        title: 'Works',
        items: [
          { id: 'w1', caption: 'Work one', image: img('a/a1/One.jpg', 'src_img') },
          { id: 'w2', caption: 'Work two', image: img('b/b2/Two.jpg', 'src_img') },
        ],
      },
    },
    { id: 'ref', type: 'SourceReference', props: { sourceRef: 'src_dates' } },
  ],
  sources: [src('src_dates'), src('src_img', { tool: 'commons_media' })],
  actions: [
    { id: 'a_add', kind: 'compare_add', componentId: 'cmp', label: 'Add a subject' },
    { id: 'a_open', kind: 'open_detail', componentId: 'gal', label: 'Open work' },
  ],
});

/** Applies a mutation to a fresh valid spec (typed loosely: mutations are meant to break the contract). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const mutate = (fn: (s: any) => void): unknown => {
  const s = validSpec();
  fn(s);
  return s;
};

/** A deep chain of Stacks (depth n) ending in a Text. */
export const deepSpec = (depth: number): UISpec => {
  const nodes: UISpec['nodes'] = [];
  for (let i = 0; i < depth - 1; i++)
    nodes.push({
      id: `s${i}`,
      type: 'Stack',
      props: { direction: 'vertical' },
      children: [`s${i + 1}`, `t${i}`],
    });
  for (let i = 0; i < depth - 1; i++)
    nodes.push({ id: `t${i}`, type: 'Text', props: { text: `Level ${i}`, tone: 'body' } });
  nodes.push({ id: `s${depth - 1}`, type: 'Text', props: { text: 'Leaf', tone: 'body' } });
  return { ...validSpec(), root: 's0', nodes, sources: [], actions: [] };
};

/** n Text nodes under one Stack (the Stack has at most maxChildren children, so nest in groups). */
export const wideSpec = (n: number): UISpec => {
  const groups = Math.ceil(n / 10);
  const nodes: UISpec['nodes'] = [
    {
      id: 'root',
      type: 'Stack',
      props: { direction: 'vertical' },
      children: Array.from({ length: groups }, (_, g) => `g${g}`),
    },
  ];
  for (let g = 0; g < groups; g++) {
    const kids = Array.from({ length: Math.min(10, n - g * 10) }, (_, i) => `t${g}_${i}`);
    nodes.push({ id: `g${g}`, type: 'Stack', props: { direction: 'vertical' }, children: kids });
    for (const k of kids) nodes.push({ id: k, type: 'Text', props: { text: k, tone: 'body' } });
  }
  return { ...validSpec(), nodes, sources: [], actions: [] };
};
