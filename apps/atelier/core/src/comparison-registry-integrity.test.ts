// SIE-185 (F-04/F-02): DesignComparison enforces distinct, known vehicle variants and one row per
// (subjectId, metric). Recorded fixture only: every golden row comes from compareProportions, no live calls.
import { withSources } from '@portfolio/agent/live';
import { describe, expect, it } from 'vitest';
import { atelierRuntime, compareProportions, toSource } from './domain.js';

const runtime = atelierRuntime();
const IDS = ['countach-lp400', 'countach-lp500s'];
const comparison = compareProportions(IDS);
const { sources } = withSources(comparison, toSource);

type Row = {
  id: string;
  subjectId: string;
  metric: string;
  value?: number;
  unit: string;
  confidence: string;
  sourceRef: string;
};
type Subject = { id: string; label: string };

const rows = (): Row[] =>
  comparison.measures.map((m) => ({
    id: m.id,
    subjectId: m.vehicleId,
    metric: m.metric,
    ...('value' in m ? { value: m.value } : {}),
    unit: m.unit,
    confidence: m.confidence,
    sourceRef: m.sourceId,
  }));
const subjects = (): Subject[] => comparison.subjects.map((s) => ({ id: s.id, label: s.name }));

const issues = (s: Subject[], measures: Row[]) => {
  const r = runtime.validate({
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'compare', confidence: 'high' },
    root: 'main',
    nodes: [
      {
        id: 'main',
        type: 'DesignComparison',
        props: { title: 'Countach variants', subjects: s, measures, summary: 'Variants compared.' },
      },
    ],
    sources,
    actions: [],
  });
  return r.ok ? [] : r.issues.map((i) => ({ code: i.code, path: i.path.replace(/^main\./, '') }));
};
const codes = (s: Subject[], m: Row[]) => issues(s, m).map((i) => i.code);

describe('DesignComparison registry integrity (SIE-185)', () => {
  it('accepts the compareProportions-derived golden, with LP500S gaps and the LP400 ratio', () => {
    const m = rows();
    expect(m.some((r) => r.subjectId === 'countach-lp500s' && r.confidence === 'gap')).toBe(true);
    expect(
      m.some((r) => r.subjectId === 'countach-lp400' && r.metric === 'wheelbase_to_length'),
    ).toBe(true);
    expect(issues(subjects(), m)).toEqual([]);
  });

  it('allows the same metric once for each distinct variant, and does not require every metric', () => {
    const m = rows().filter((r) => r.metric === 'length');
    expect(m.map((r) => r.subjectId).sort()).toEqual([...IDS].sort());
    expect(issues(subjects(), m)).toEqual([]);
  });

  it('rejects a duplicate subject id at the repeated entry', () => {
    const s = subjects();
    const dup = [s[0]!, { id: s[0]!.id, label: 'Again' }];
    expect(
      issues(
        dup,
        rows().filter((r) => r.subjectId === s[0]!.id),
      ),
    ).toContainEqual({
      code: 'duplicate_comparison_subject',
      path: 'subjects.1.id',
    });
  });

  it.each(['no-such-variant', 'gandini', 'bertone', 'Countach', 'MIURA-P400', ' miura-p400'])(
    'rejects %s as a comparison subject even when its measures match',
    (id) => {
      const s = [subjects()[0]!, { id, label: 'Imposter' }];
      const m = [
        ...rows().filter((r) => r.subjectId === s[0]!.id),
        { ...rows()[0]!, id: 'x-1', subjectId: id },
      ];
      const found = issues(s, m);
      expect(found).toContainEqual({ code: 'unknown_comparison_subject', path: 'subjects.1.id' });
      expect(found.map((i) => i.code)).not.toContain('unknown_subject');
    },
  );

  it('rejects a repeated (subjectId, metric) pair with a different row id, value or gap state', () => {
    const base = rows();
    const first = base.find((r) => r.metric === 'length')!;
    const variants: Row[] = [
      { ...first, id: 'other-id' },
      { ...first, id: 'other-id', value: (first.value ?? 1000) + 1 },
      (() => {
        const { value: _v, ...rest } = first;
        return { ...rest, id: 'other-id', confidence: 'gap' };
      })(),
    ];
    for (const dup of variants) {
      const m = [...base, dup];
      expect(issues(subjects(), m)).toContainEqual({
        code: 'duplicate_measure',
        path: `measures.${m.length - 1}`,
      });
    }
  });

  it('rejects a repeated gap row for the same subject and metric', () => {
    const base = rows();
    const gap = base.find((r) => r.confidence === 'gap')!;
    const m = [...base, { ...gap, id: 'gap-again' }];
    expect(issues(subjects(), m)).toContainEqual({
      code: 'duplicate_measure',
      path: `measures.${m.length - 1}`,
    });
  });

  it('keeps the existing measure codes', () => {
    const m = rows();
    expect(codes(subjects(), [{ ...m[0]!, subjectId: 'miura-p400' }])).toContain('unknown_subject');
    expect(codes(subjects(), [{ ...m[0]!, confidence: 'gap' }])).toContain('gap_mismatch');
    expect(codes(subjects(), [{ ...m[0]!, unit: 'ratio' }])).toContain('unit_mismatch');
    expect(codes(subjects(), [{ ...m[0]!, sourceRef: 'src_missing' }].slice(0, 1))).not.toEqual([]);
  });
});
