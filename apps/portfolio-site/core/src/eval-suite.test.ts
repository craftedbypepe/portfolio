// The deterministic eval suite (SIE-121) at $0: the cases are well formed, stratified, cover every registry
// extension, and every row scores as the case expects.
import { EvalCaseSchema, negativeShare, runCases } from '@portfolio/evals';
import { pipeline } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { portfolioSiteEvalCases } from '../scripts/eval-cases.js';
import { PORTFOLIO_SITE_EXTENSIONS, portfolioSiteRuntime } from './domain.js';

const cases = portfolioSiteEvalCases();
const registry = portfolioSiteRuntime().registry;

describe('Portfolio Site deterministic eval suite', () => {
  it('every case parses with EvalCaseSchema and caseIds are unique', () => {
    for (const c of cases) expect(() => EvalCaseSchema.parse(c), c.caseId).not.toThrow();
    expect(new Set(cases.map((c) => c.caseId)).size).toBe(cases.length);
  });

  it('at least 30% of cases are negative', () => {
    expect(negativeShare(cases)).toBeGreaterThanOrEqual(0.3);
  });

  it('every registry extension appears in at least one passing pipeline case', () => {
    const passingTypes = new Set(
      cases
        .filter((c) => c.mechanic === 'pipeline' && c.expected.verdict === 'pass')
        .flatMap((c) => {
          const r = pipeline(registry, c.input, null);
          return r.outcome === 'pass' ? r.spec.nodes.map((n) => n.type) : [];
        }),
    );
    for (const ext of PORTFOLIO_SITE_EXTENSIONS) expect(passingTypes, ext.type).toContain(ext.type);
  });

  it('has no FE-02 cases (no project router)', () => {
    expect(cases.filter((c) => c.mechanic === 'FE-02')).toEqual([]);
  });

  it('every row matches its expected verdict and codes', () => {
    const rows = runCases(cases, { registry });
    expect(rows.filter((r) => !r.pass)).toEqual([]);
    expect(rows).toHaveLength(cases.length);
  });
});
