// The Atria deterministic eval suite (SIE-113) at $0: every case is valid data, the negative quota holds, every
// Atria registry extension has a passing pipeline case, every component `check` rule has a negative that fires it,
// and every row scores as the case says. The suite's own baseline check runs in `bun run eval`.
import { EvalCaseSchema, MIN_NEGATIVE_SHARE, negativeShare, runCases } from '@portfolio/evals';
import type { UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { atriaEvalCases } from '../scripts/eval-cases.js';
import { ATRIA_EXTENSIONS, atriaRuntime } from './domain.js';

const cases = atriaEvalCases().map((c) => EvalCaseSchema.parse(c));
const ctx = { registry: atriaRuntime().registry };

describe('Atria deterministic eval suite', () => {
  it('every case parses, with a unique caseId, for the atria project', () => {
    expect(cases.length).toBeGreaterThanOrEqual(14);
    expect(new Set(cases.map((c) => c.caseId)).size).toBe(cases.length);
    for (const c of cases) expect(c.project).toBe('atria');
  });

  it('keeps at least 30% negatives', () => {
    expect(negativeShare(cases)).toBeGreaterThanOrEqual(MIN_NEGATIVE_SHARE);
  });

  it('has no FE-02 case (Atria has no router)', () => {
    expect(cases.filter((c) => c.mechanic === 'FE-02')).toEqual([]);
  });

  it('every Atria registry extension appears in a passing pipeline case', () => {
    const passing = cases.filter((c) => c.mechanic === 'pipeline' && c.expected.verdict === 'pass');
    const types = new Set(passing.flatMap((c) => (c.input as UISpec).nodes.map((n) => n.type)));
    for (const ext of ATRIA_EXTENSIONS) expect(types).toContain(ext.type);
  });

  it('every component check rule has a negative pipeline case expecting its code', () => {
    const codes = new Set(
      cases
        .filter((c) => c.mechanic === 'pipeline' && c.stratum === 'negative')
        .flatMap((c) => c.expected.codes ?? []),
    );
    for (const code of [
      'unknown_amount_mismatch',
      'unknown_counted_as_known',
      'total_mismatch',
      'over_budget_option',
      'cost_without_tool_source',
      'lock_violated',
      'slot_lock_moved',
    ])
      expect(codes).toContain(code);
  });

  it('every row scores as its case expects', () => {
    const rows = runCases(cases, ctx);
    expect(rows.filter((r) => !r.pass)).toEqual([]);
    expect(rows).toHaveLength(cases.length);
  });
});
