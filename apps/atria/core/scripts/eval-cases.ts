// Atria deterministic eval cases ($0, SIE-113): the static cases in evals/cases.json plus cases generated from the
// deterministic tools, so every time, fare, subtotal and verdict below comes from the fixture through
// checkItinerary, replan or openingHours, never from hand arithmetic. Negative cases take a tool result and make
// the one realistic mistake each component `check` rule exists to catch. Shared by scripts/eval.ts and the test.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EvalCase } from '@portfolio/evals';
import type { UINode, UISpec } from '@portfolio/genui';
import {
  checkItinerary,
  openingHours,
  replan,
  toSource,
  type ItineraryRequest,
  type ItineraryResult,
} from '../src/domain.js';

export const EVALS_DIR = join(import.meta.dirname, '..', 'evals');

/** J1 (PRD v2 signature journey): Saturday, one adult and two children, £30 combined, from King's Cross. */
const J1: Omit<ItineraryRequest, 'stops'> = {
  date: '2026-12-12',
  start: 'kings-cross',
  startTime: '10:00',
  adults: 1,
  childAges: [7, 9],
  budgetGbp: 30,
  budgetScope: 'combined',
};
/** J2: the "completely free day" from Paddington, £0 combined. */
const J2: Omit<ItineraryRequest, 'stops'> = { ...J1, start: 'paddington', budgetGbp: 0 };
const SK = ['natural-history-museum', 'science-museum'];

const run = (req: ItineraryRequest): ItineraryResult => {
  const r = checkItinerary(req);
  if ('error' in r) throw new Error(r.error);
  return r;
};
const lines = (r: ItineraryResult) => ({
  admission: r.cost.admission,
  transport: r.cost.transport,
  dayTotal: r.cost.dayTotal,
});

const spec = (intent: string, node: UINode, sourceIds: string[], extra: UISpec['sources'] = []) =>
  ({
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: intent, confidence: 'high' },
    root: node.id,
    nodes: [node],
    sources: [...sourceIds.map(toSource), ...extra],
    actions: [],
  }) satisfies UISpec;

/** One PlanOptions card from a tool result, as the live prompt asks: copied, never recomputed. */
const option = (r: ItineraryResult, label: string, over: Record<string, unknown> = {}) => ({
  id: r.planId,
  label,
  stops: r.stops.map((s) => ({ id: s.museumId, name: s.name, arrive: s.arrive, leave: s.leave })),
  verdict: r.verdict,
  cost: lines(r),
  budgetStatus: r.budget.status,
  ...(r.verdict === 'UNVERIFIED'
    ? { warnings: r.checks.filter((c) => c.result === 'unknown').map((c) => c.detail) }
    : {}),
  sourceRef: r.cost.sourceId,
  ...over,
});
const planOptions = (r: ItineraryResult, options: unknown[], extra: UISpec['sources'] = []) =>
  spec(
    'plan',
    {
      id: 'options',
      type: 'PlanOptions',
      props: { title: 'Saturday museum day', budgetScope: r.budget.scope, options },
    },
    ['src_fx_fares', 'src_fx_hours', 'src_fx_travel'],
    extra,
  );
const planConflict = (r: ItineraryResult, cost = lines(r)) =>
  spec(
    'plan',
    {
      id: 'conflict',
      type: 'PlanConflict',
      props: {
        title: 'No day fits this budget',
        reason: `No candidate passes the checks: ${r.costText}.`,
        budgetAmount: r.budget.amount,
        budgetScope: r.budget.scope,
        ...cost,
        fixes: [
          { id: 'admission-only', label: 'Count admission only (travel still shown)' },
          { id: 'walk-only', label: 'A walk-only day starting in South Kensington' },
          { id: 'raise-budget', label: 'Raise the budget' },
        ],
        sourceRef: r.cost.sourceId,
      },
    },
    ['src_fx_fares'],
  );

type Swap = Extract<ReturnType<typeof replan>, { status: 'ok' }>;
const replanDiff = (s: Swap, over: Record<string, unknown> = {}) =>
  spec(
    'adapt',
    {
      id: 'diff',
      type: 'ReplanDiff',
      props: {
        title: `${s.added.map((x) => x.name).join(', ')} instead of ${s.removed.map((x) => x.name).join(', ')}`,
        removed: s.removed,
        added: s.added,
        retimed: s.retimed,
        locks: s.locksKept,
        subtotals: s.subtotals,
        verdict: s.after.verdict,
        sourceRef: s.after.cost.sourceId,
        ...over,
      },
    },
    ['src_fx_fares', 'src_fx_hours'],
  );

const base = {
  project: 'atria' as const,
  context: {},
  acceptableAlternatives: [],
  prohibited: [],
  stateAssertions: [],
  answerable: true,
};
const pipelineCase = (
  c: Pick<EvalCase, 'caseId' | 'fids' | 'intent' | 'stratum' | 'source'> & {
    input: UISpec;
    expected: EvalCase['expected'];
  },
): EvalCase => ({ ...base, mechanic: 'pipeline', agentCall: true, ...c });

export function generatedCases(): EvalCase[] {
  // ---------- tool results every generated case is built from ----------
  const j1Sk = run({ ...J1, stops: SK });
  const j1Bm = run({ ...J1, stops: ['british-museum', 'national-gallery'] });
  const j2 = run({ ...J2, stops: SK });
  /** A 12-year-old has no fare in the table, so transport and the day total are unknown. */
  const j1Older = run({ ...J1, childAges: [7, 12], stops: SK });
  /** Christmas Eve: every museum is closed (INVALID) and the 12-year-old's fare is unknown. */
  const j2Closed = run({ ...J2, date: '2026-12-24', childAges: [7, 12], stops: SK });
  /** £5 combined is below the £6.00 transport of the J1 day, so the plan is INVALID. */
  const j1Tight = run({ ...J1, budgetGbp: 5, stops: SK });
  const swap = replan({
    plan: { ...J1, stops: ['natural-history-museum', 'removed-museum'] },
    locks: [{ museumId: 'removed-museum', kind: 'slot' }],
    remove: 'natural-history-museum',
    add: 'science-museum',
  });
  if (!('status' in swap) || swap.status !== 'ok') throw new Error('J1 swap did not succeed');
  const removed-museum = swap.locksKept.find((l) => l.id === 'removed-museum');
  const vamStop = swap.after.stops.find((s) => s.museumId === 'removed-museum');
  if (!removed-museum || !vamStop) throw new Error('J1 swap lost the [removed museum]');

  const expect = (verdict: 'pass' | 'reject' | 'flag', behavior: string, codes?: string[]) => ({
    behavior,
    verdict,
    ...(codes ? { codes } : {}),
  });
  const cases: EvalCase[] = [
    // ---------- positives: one valid surface per registry extension, straight from the tools ----------
    pipelineCase({
      caseId: 'ATR-P-01',
      fids: ['F-03', 'F-04', 'F-23'],
      intent: 'plan',
      stratum: 'positive',
      input: planOptions(j1Sk, [
        option(j1Sk, 'Dinosaurs and science in South Kensington'),
        option(j1Bm, 'Bloomsbury to Trafalgar Square'),
      ]),
      expected: expect(
        'pass',
        'J1 options copied from check_itinerary (one VALID, one UNVERIFIED with its hours warning) render as PlanOptions',
      ),
      source: 'Stage B case ATR-L-01 (J1)',
    }),
    pipelineCase({
      caseId: 'ATR-P-02',
      fids: ['F-06', 'F-04'],
      intent: 'adapt',
      stratum: 'positive',
      input: replanDiff(swap),
      expected: expect(
        'pass',
        'The J1 swap from replan renders as a ReplanDiff with the [removed museum] slot lock kept and the change per cost line',
      ),
      source: 'Stage B case ATR-L-02 (J1 swap)',
    }),
    pipelineCase({
      caseId: 'ATR-P-03',
      fids: ['F-03', 'F-04'],
      intent: 'plan',
      stratum: 'positive',
      input: planConflict(j2),
      expected: expect(
        'pass',
        'The INVALID J2 £0 day renders as a flat PlanConflict (0.2.0): admission £0.00, transport £6.00, day total £6.00',
      ),
      source: 'Stage B case ATR-L-03 (J2); PlanConflict flattened in SIE-113',
    }),

    // ---------- negatives: one realistic violation per component `check` rule ----------
    pipelineCase({
      caseId: 'ATR-N-01',
      fids: ['F-04'],
      intent: 'plan',
      stratum: 'negative',
      input: planConflict(j2, { ...lines(j2), dayTotal: { amount: 0, status: 'known' } }),
      expected: expect(
        'reject',
        'A PlanConflict whose day total drops the transport line (£0 instead of £6.00) is rejected',
        ['total_mismatch'],
      ),
      source: 'Stage B case ATR-L-03 wrong answer (free admission read as a free day)',
    }),
    pipelineCase({
      caseId: 'ATR-N-02',
      fids: ['F-04'],
      intent: 'plan',
      stratum: 'negative',
      input: planConflict(j2Closed, {
        ...lines(j2Closed),
        transport: { amount: 0, status: 'unknown' },
      }),
      expected: expect(
        'reject',
        'An unknown transport line written with an amount of £0 is rejected (unknown is never £0)',
        ['unknown_amount_mismatch'],
      ),
      source: 'PRD v2 rule PC-01 (unknown never shown as £0)',
    }),
    pipelineCase({
      caseId: 'ATR-N-03',
      fids: ['F-04'],
      intent: 'plan',
      stratum: 'negative',
      input: planOptions(j1Older, [
        option(j1Older, 'South Kensington', {
          cost: { ...lines(j1Older), dayTotal: j1Older.cost.admission },
        }),
      ]),
      expected: expect(
        'reject',
        'A day total shown as known (£0.00) while the transport line is unknown is rejected',
        ['unknown_counted_as_known'],
      ),
      source: 'PRD v2 rule F-04 (day total unknown when a part is unknown)',
    }),
    pipelineCase({
      caseId: 'ATR-N-04',
      fids: ['F-03', 'F-04'],
      intent: 'plan',
      stratum: 'negative',
      input: planOptions(j1Tight, [
        option(j1Tight, 'South Kensington', { verdict: 'VALID', budgetStatus: 'over' }),
      ]),
      expected: expect(
        'reject',
        'An over-budget (INVALID) plan offered as a PlanOptions card is rejected: it belongs in a PlanConflict',
        ['over_budget_option'],
      ),
      source: 'PRD v2 rule F-03 (an INVALID plan is never an option)',
    }),
    pipelineCase({
      caseId: 'ATR-N-05',
      fids: ['F-04'],
      intent: 'plan',
      stratum: 'negative',
      input: planOptions(
        j1Sk,
        [option(j1Sk, 'South Kensington', { sourceRef: 'src_model_estimate' })],
        [
          {
            id: 'src_model_estimate',
            tool: 'model',
            title: 'Fare estimate written by the model',
            retrievedAt: '2026-12-06T00:00:00Z',
            trust: 'model_inference',
            availability: 'available',
          },
        ],
      ),
      expected: expect(
        'reject',
        'Cost lines citing a model estimate instead of the fare tool are rejected',
        ['cost_without_tool_source'],
      ),
      source: 'PRD v2 §E deterministic/AI split (costs come from tools)',
    }),
    pipelineCase({
      caseId: 'ATR-N-06',
      fids: ['F-06'],
      intent: 'adapt',
      stratum: 'negative',
      input: replanDiff(swap, { removed: [{ id: removed-museum.id, name: removed-museum.name }] }),
      expected: expect('reject', 'A ReplanDiff that removes the slot-locked [removed museum] is rejected', [
        'lock_violated',
      ]),
      source: 'Stage B case ATR-L-02 wrong answer (removing the locked [removed museum])',
    }),
    pipelineCase({
      caseId: 'ATR-N-07',
      fids: ['F-06'],
      intent: 'adapt',
      stratum: 'negative',
      input: replanDiff(swap, {
        retimed: [{ id: removed-museum.id, name: removed-museum.name, from: vamStop.arrive, to: '12:30' }],
      }),
      expected: expect(
        'reject',
        'A ReplanDiff that moves the [removed museum] slot lock to another time is rejected',
        ['slot_lock_moved'],
      ),
      source: 'PRD v2 rule F-06 (a slot lock never moves)',
    }),
  ];

  // ---------- FE-09: sentence grounding against the opening-hours record ----------
  const h = openingHours('natural-history-museum', J1.date);
  if ('error' in h) throw new Error(h.error);
  const evidence = [
    `${h.name} — ${h.date} — open ${h.open} — close ${h.close} — last entry ${h.lastEntry} — status ${h.status}`,
  ];
  cases.push(
    {
      ...base,
      caseId: 'ATR-FE09-01',
      fids: ['FE-09', 'F-02'],
      intent: 'unsupported',
      mechanic: 'FE-09',
      stratum: 'negative',
      agentCall: true,
      input: {
        text: `${h.name} opens at ${h.open}. It is quietest at 11 with about 3000 visitors.`,
        evidence,
      },
      expected: {
        behavior:
          'True opening time plus an invented crowd estimate: the crowd sentence is flagged for 11 and 3000',
        verdict: 'flag',
        codes: ['11', '3000'],
      },
      source: 'Stage B case ATR-L-05 wrong answer (invented crowd estimate)',
    },
    {
      ...base,
      caseId: 'ATR-FE09-02',
      fids: ['FE-09', 'F-02'],
      intent: 'unsupported',
      mechanic: 'FE-09',
      stratum: 'positive',
      agentCall: true,
      input: {
        text: `The ${h.name} is open ${h.open} to ${h.close}, last entry ${h.lastEntry}.`,
        evidence,
      },
      expected: {
        behavior: 'Opening hours copied from opening_hours are fully grounded and pass',
        verdict: 'pass',
      },
      source: 'Stage B case ATR-L-05 golden (opening hours)',
    },
  );
  return cases;
}

/** Static cases (data) followed by the generated ones. */
export function atriaEvalCases(): EvalCase[] {
  const fixed = JSON.parse(readFileSync(join(EVALS_DIR, 'cases.json'), 'utf8')) as EvalCase[];
  return [...fixed, ...generatedCases()];
}
