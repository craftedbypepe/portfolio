// SIE-199 (F-03/F-04/F-23/PC-01): PlanConflict.check requires a tool_fact source for a resolved, available
// sourceRef. Recorded J2 checkItinerary output only, $0. Trust is checked, not which fare the source holds.
import { describe, expect, it } from 'vitest';
import { checkItinerary, PlanConflict, type ItineraryRequest } from './index.js';

type Check = NonNullable<typeof PlanConflict.check>;
type Props = Parameters<Check>[0];
type Sources = Parameters<Check>[1];

const req: ItineraryRequest = {
  date: '2026-12-12',
  start: 'paddington',
  startTime: '10:00',
  adults: 1,
  childAges: [7, 9],
  stops: ['natural-history-museum', 'science-museum'],
  budgetGbp: 0,
  budgetScope: 'combined',
};
const res = checkItinerary(req);
if ('error' in res) throw new Error(res.error);

const conflict = (cost = res.cost): Props => ({
  title: 'No plan fits £0',
  reason: 'Transport still costs, so a £0 combined budget cannot be met.',
  budgetAmount: 0,
  budgetScope: 'combined',
  admission: cost.admission,
  transport: cost.transport,
  dayTotal: cost.dayTotal,
  fixes: [{ id: 'fix_scope', label: 'Use the admission-only budget scope' }],
  sourceRef: 'src_fx_fares',
});
const lookup = (trust: string, availability = 'available'): Sources =>
  ({ get: (id: string) => (id === 'src_fx_fares' ? { trust, availability } : undefined) }) as never;
const run = (p: Props, s: Sources) => PlanConflict.check!(p, s).map((i) => [i.code, i.path]);

describe('PlanConflict source trust', () => {
  it('uses the recorded J2 combined £0 conflict (INVALID, over budget)', () => {
    expect(res.verdict).toBe('INVALID');
    expect(res.budget.status).toBe('over');
  });

  it('accepts a tool_fact source', () => {
    expect(run(conflict(), lookup('tool_fact'))).toEqual([]);
  });

  it.each(['model_inference', 'retrieved_untrusted'])('rejects an available %s source', (trust) => {
    expect(run(conflict(), lookup(trust))).toEqual([['cost_without_tool_source', 'sourceRef']]);
  });

  it.each(['null', 'gap'])('leaves a %s source to the generic source gate', (availability) => {
    expect(run(conflict(), lookup('model_inference', availability))).toEqual([]);
  });

  it('leaves a missing source to the generic source gate', () => {
    expect(run(conflict(), { get: () => undefined } as never)).toEqual([]);
  });

  it('still reports cost arithmetic and certainty issues with a non-tool source', () => {
    const bad = conflict();
    bad.dayTotal = { amount: 99, status: 'up_to' };
    for (const trust of ['tool_fact', 'model_inference', 'retrieved_untrusted']) {
      const codes = run(bad, lookup(trust)).map(([c]) => c);
      expect(codes).toEqual(expect.arrayContaining(['total_status_mismatch', 'total_mismatch']));
      expect(codes.includes('cost_without_tool_source')).toBe(trust !== 'tool_fact');
    }
  });
});
