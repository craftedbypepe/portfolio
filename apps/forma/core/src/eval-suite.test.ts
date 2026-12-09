// The Forma deterministic eval suite (SIE-119) at $0: the cases are well formed, stratified, cover every Forma
// registry extension and every domain check rule, agree with the engine tools, and every row scores as intended.
import { EvalCaseSchema, MIN_NEGATIVE_SHARE, negativeShare, runCases } from '@portfolio/evals';
import { describe, expect, it } from 'vitest';
import { formaEvalCases, staticCases, toolFacts } from '../scripts/eval-cases.js';
import { FORMA_EXTENSIONS, formaRuntime } from './domain.js';

const cases = formaEvalCases().map((c) => EvalCaseSchema.parse(c));
const rows = runCases(cases, { registry: formaRuntime().registry });
const rowOf = (id: string) => rows.find((r) => r.caseId === id)!;
const nodeTypes = (spec: unknown) =>
  ((spec as { nodes?: { type: string }[] }).nodes ?? []).map((n) => n.type);

describe('Forma deterministic eval suite', () => {
  it('every case parses with EvalCaseSchema, is a Forma case, and has a unique caseId', () => {
    expect(() => staticCases().map((c) => EvalCaseSchema.parse(c))).not.toThrow();
    expect(cases.every((c) => c.project === 'forma')).toBe(true);
    const ids = cases.map((c) => c.caseId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(cases.length).toBeGreaterThanOrEqual(14);
    expect(cases.length).toBeLessThanOrEqual(24);
  });

  it('at least 30% of the cases are negative', () => {
    expect(negativeShare(cases)).toBeGreaterThanOrEqual(MIN_NEGATIVE_SHARE);
  });

  it('every row scores as the case intends', () => {
    expect(rows.filter((r) => !r.pass)).toEqual([]);
    expect(rows).toHaveLength(cases.length);
  });

  it('every Forma registry extension appears in a passing positive pipeline case', () => {
    const covered = new Set(
      cases
        .filter(
          (c) =>
            c.mechanic === 'pipeline' &&
            c.stratum === 'positive' &&
            c.expected.verdict === 'pass' &&
            rowOf(c.caseId).pass,
        )
        .flatMap((c) => nodeTypes(c.input)),
    );
    for (const ext of FORMA_EXTENSIONS) expect(covered).toContain(ext.type);
  });

  it('every domain check rule has a negative pipeline case that expects its code', () => {
    const expected = new Set(
      cases
        .filter((c) => c.mechanic === 'pipeline' && c.stratum === 'negative')
        .flatMap((c) => c.expected.codes ?? []),
    );
    for (const code of [
      'geometry_without_tool_source',
      'metric_without_confirmed_scale',
      'rejected_without_reason',
    ])
      expect(expected).toContain(code);
    // The untrusted-source rule is tested on each of the three extensions.
    const untrusted = cases.filter((c) =>
      c.expected.codes?.includes('geometry_without_tool_source'),
    );
    expect(new Set(untrusted.flatMap((c) => nodeTypes(c.input)))).toEqual(
      new Set(FORMA_EXTENSIONS.map((e) => e.type)),
    );
  });

  it('has no FE-02 case (Forma has no router) and no sketch or image case (F-02 is blocked)', () => {
    expect(cases.some((c) => c.mechanic === 'FE-02' || c.fids.includes('FE-02'))).toBe(false);
    expect(cases.some((c) => c.fids.includes('F-02'))).toBe(false);
    expect(JSON.stringify(cases)).not.toMatch(/sketch|photo|image|upload/i);
  });

  it('the rejected and valid previews are the engine verdicts', () => {
    expect(toolFacts.lengthen).toMatchObject({
      status: 'rejected',
      reason: 'Wall w1 must stay 8 m (typed dimension)',
      appliedToPlan: false,
    });
    expect(toolFacts.widen).toMatchObject({ status: 'preview', appliedToPlan: false });
    expect(toolFacts.moveW5).toMatchObject({ status: 'preview', appliedToPlan: false });
  });

  it('values in the static cases are the values the engine tools return', () => {
    const { four, two, kitchen, bathroom, findings } = toolFacts;
    const input = (id: string) => cases.find((c) => c.caseId === id)!.input;
    const json = (id: string) => JSON.stringify(input(id));

    // FE-01: the ids name rooms the plans have, and the Living rooms really are two different rooms.
    expect(two.rooms.find((r) => r.id === 'bed')?.name).toBe('Bedroom');
    expect(two.rooms.find((r) => r.id === 'living')?.area).toBe(24);
    expect(four.rooms.find((r) => r.id === 'living')?.area).toBe(17.82);
    expect(json('FOR-FE01-02')).toContain('forma:two-room/living');
    expect(json('FOR-FE01-02')).toContain('forma:four-room/living');

    // FE-08: the kitchen area is the room_details value.
    expect(json('FOR-FE08-02')).toContain(`"value":${kitchen.area}`);

    // FE-09: the evidence is the bathroom as room_details returns it.
    const d3 = bathroom.openings.find((o) => o.id === 'd3')!;
    const narrow = findings.issues.find((i) => i.ids.includes('d3'))!;
    for (const id of ['FOR-FE09-01', 'FOR-FE09-02'])
      expect((input(id) as { evidence: string[] }).evidence).toEqual([
        `${bathroom.name} — centreline area ${bathroom.area} m² — door ${d3.id} ${d3.width} m`,
        `${narrow.code} (${narrow.severity}): ${narrow.message}`,
      ]);
  });
});
