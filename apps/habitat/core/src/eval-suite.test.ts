// The Habitat deterministic eval suite (SIE-117) at $0: cases parse, ids are unique, negatives are at least 30%,
// every Habitat registry extension appears in a passing pipeline case, every domain check rule has a negative,
// and every row scores as its case expects.
import { EvalCaseSchema, MIN_NEGATIVE_SHARE, negativeShare, runCases } from '@portfolio/evals';
import type { UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { habitatCases } from '../scripts/cases.js';
import { HABITAT_EXTENSIONS, habitatRuntime } from './domain.js';

const cases = habitatCases();
const registry = habitatRuntime().registry;

describe('Habitat deterministic eval suite', () => {
  it('every case parses with EvalCaseSchema and caseIds are unique', () => {
    for (const c of cases) expect(() => EvalCaseSchema.parse(c), c.caseId).not.toThrow();
    const ids = cases.map((c) => c.caseId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(cases.every((c) => c.project === 'habitat')).toBe(true);
  });

  it('at least 30% of cases are negative, and there are no FE-02 cases (no Habitat router)', () => {
    expect(negativeShare(cases)).toBeGreaterThanOrEqual(MIN_NEGATIVE_SHARE);
    expect(cases.some((c) => c.mechanic === 'FE-02')).toBe(false);
  });

  it('every registry extension appears in at least one passing pipeline case', () => {
    const passing = cases.filter((c) => c.mechanic === 'pipeline' && c.expected.verdict === 'pass');
    const types = new Set(passing.flatMap((c) => (c.input as UISpec).nodes.map((n) => n.type)));
    for (const ext of HABITAT_EXTENSIONS) expect(types, ext.type).toContain(ext.type);
  });

  it('every domain check rule has a negative pipeline case expecting its code', () => {
    const expected = new Set(
      cases
        .filter((c) => c.mechanic === 'pipeline' && c.stratum === 'negative')
        .flatMap((c) => c.expected.codes ?? []),
    );
    for (const code of [
      'country_scope_unlabelled',
      'rent_in_shared_column',
      'incomplete_row',
      'claim_without_row',
      'claim_contradicts_values',
      'period_unlabelled',
      'month_outside_period',
      'missing_line_amount',
      'scaled_without_tool_source',
      'simulator_total_mismatch',
      'simulator_complete_mismatch',
      'remaining_while_incomplete',
      'simulator_remaining_mismatch',
    ])
      expect(expected, code).toContain(code);
  });

  it('every row scores as its case expects', () => {
    const rows = runCases(cases, { registry });
    expect(rows.filter((r) => !r.pass)).toEqual([]);
    expect(rows).toHaveLength(cases.length);
  });
});
