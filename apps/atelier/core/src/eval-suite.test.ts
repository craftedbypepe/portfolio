// The Atelier deterministic eval suite (SIE-115) at $0: every case parses, IDs are unique, negatives are at least
// 30%, every registry extension passes in a pipeline case, and every row matches its expected verdict and codes.
import { EvalCaseSchema, negativeShare, runCases } from '@portfolio/evals';
import type { UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { atelierCases } from '../scripts/eval-cases.js';
import { ATELIER_EXTENSIONS, atelierRuntime } from './domain.js';

const cases = atelierCases();
const rows = runCases(cases, { registry: atelierRuntime().registry });

describe('Atelier deterministic eval suite', () => {
  it('parses every case with the shared schema', () => {
    for (const c of cases) expect(() => EvalCaseSchema.parse(c), c.caseId).not.toThrow();
    expect(cases.every((c) => c.project === 'atelier')).toBe(true);
  });

  it('has unique case IDs', () => {
    const ids = cases.map((c) => c.caseId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps at least 30% negatives', () => {
    expect(negativeShare(cases)).toBeGreaterThanOrEqual(0.3);
  });

  it('covers every registry extension in a passing pipeline case', () => {
    const passingTypes = new Set(
      cases
        .filter((c) => c.mechanic === 'pipeline' && c.expected.verdict === 'pass')
        .filter((c) => rows.find((r) => r.caseId === c.caseId)?.pass)
        .flatMap((c) => (c.input as UISpec).nodes.map((n) => n.type)),
    );
    for (const ext of ATELIER_EXTENSIONS) expect(passingTypes, ext.type).toContain(ext.type);
  });

  it('matches every expected verdict and code', () => {
    expect(rows).toHaveLength(cases.length);
    for (const r of rows) expect(r.pass, `${r.caseId}: ${r.expected} vs ${r.observed}`).toBe(true);
  });
});
