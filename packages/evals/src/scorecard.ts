// Scorecards and replication (Evaluation Framework "Scoring" and "Reporting"; SF-15 item 1).
// Results are dimension-level, every row names its mode, and deterministic results carry no timestamps so two
// runs hash identically.
import type { EvalMode } from './case.js';

export const DIMENSIONS = [
  'intent',
  'composition',
  'schema',
  'grounding',
  'state',
  'interaction',
  'accessibility',
  'responsive',
  'recovery',
  'routing',
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export interface ResultRow {
  caseId: string;
  dimension: Dimension;
  mode: EvalMode;
  /** For deterministic and recorded rows: did the observed verdict match the expected one. */
  pass: boolean;
  expected: string;
  observed: string;
  detail?: string;
}

export interface DimensionSummary {
  dimension: Dimension;
  mode: EvalMode;
  passed: number;
  total: number;
}

/** Pass counts with denominators per dimension AND mode, never one blended score. */
export function summarise(rows: readonly ResultRow[]): DimensionSummary[] {
  const key = (r: ResultRow) => `${r.dimension}|${r.mode}`;
  const groups = new Map<string, ResultRow[]>();
  const meta = new Map<string, Pick<ResultRow, 'dimension' | 'mode'>>();
  for (const r of rows) {
    groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
    meta.set(key(r), { dimension: r.dimension, mode: r.mode });
  }
  return [...groups.entries()]
    .flatMap(([k, g]) => {
      const m = meta.get(k);
      return m ? [{ ...m, passed: g.filter((r) => r.pass).length, total: g.length }] : [];
    })
    .sort((a, b) => a.dimension.localeCompare(b.dimension) || a.mode.localeCompare(b.mode));
}

/** Refuses to put recorded or deterministic rows under a "live" heading (and the reverse). */
export function assertModes(rows: readonly ResultRow[], allowed: readonly EvalMode[]): void {
  const bad = rows.filter((r) => !allowed.includes(r.mode));
  if (bad.length)
    throw new Error(
      `Rows with mode ${[...new Set(bad.map((r) => r.mode))].join(', ')} are not allowed in this report`,
    );
}

/** Canonical JSON (sorted keys) for hashing. */
export const canonical = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.entries(v as Record<string, unknown>)
    .filter(([, x]) => x !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
    .join(',')}}`;
};

/** SHA-256 of the canonical results (Web Crypto: Node 20+ and browsers). */
export async function resultsHash(rows: readonly ResultRow[]): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(rows)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function toMarkdown(
  rows: readonly ResultRow[],
  meta: { title: string; commit?: string },
): string {
  const lines = [
    `# ${meta.title}`,
    '',
    meta.commit ? `Commit: \`${meta.commit}\`` : '',
    'Modes: deterministic = code checks on fixtures; recorded = saved outputs replayed; live = real model calls (none in this report unless stated).',
    '',
    '| Dimension | Mode | Passed | Total |',
    '| --- | --- | --- | --- |',
    ...summarise(rows).map((s) => `| ${s.dimension} | ${s.mode} | ${s.passed} | ${s.total} |`),
    '',
    '| Case | Dimension | Mode | Expected | Observed | Pass |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.caseId} | ${r.dimension} | ${r.mode} | ${r.expected} | ${r.observed} | ${r.pass ? 'yes' : '**no**'} |`,
    ),
  ];
  return lines.filter((l, i) => l !== '' || lines[i - 1] !== '').join('\n') + '\n';
}
