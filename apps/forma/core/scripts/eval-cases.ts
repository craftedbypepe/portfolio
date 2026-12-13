// Forma deterministic eval cases ($0, no model calls). Static cases live in evals/cases.json; the pipeline cases
// below are generated from the engine tools (describe_plan, room_details, validate_plan, preview_edit), so every
// area, width, count, finding and verdict in them is a value the engine returned on the fixture plans.
// F-02 sketch recognition is blocked: no case uses a sketch or an image.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EvalCase } from '@portfolio/evals';
import type { Source, UINode, UISpec } from '@portfolio/genui';
import { ENGINE_SOURCE, TOOLS, toSource } from '../src/domain.js';

export const EVALS_ROOT = join(import.meta.dirname, '..', 'evals');

type ToolResult<T> = Exclude<T, { error: string }>;
const ok = <T extends object>(r: T): ToolResult<T> => {
  if ('error' in r) throw new Error(String(r.error));
  return r as ToolResult<T>;
};
const only = <T>(r: { matches: T[] } | { error: string }): T => {
  if ('error' in r) throw new Error(r.error);
  const [room] = r.matches;
  if (!room || r.matches.length !== 1)
    throw new Error(`expected one room, got ${r.matches.length}`);
  return room;
};

// ---------- tool results the cases are built from ----------

const four = ok(TOOLS.describe_plan.run({ planId: 'four-room' }));
const two = ok(TOOLS.describe_plan.run({ planId: 'two-room' }));
const kitchen = only(TOOLS.room_details.run({ planId: 'four-room', room: 'kitchen' }));
const bathroom = only(TOOLS.room_details.run({ planId: 'four-room', room: 'bathroom' }));
const findings = ok(TOOLS.validate_plan.run({ planId: 'four-room' }));
const widen = ok(
  TOOLS.preview_edit.run({
    planId: 'four-room',
    edit: { kind: 'set_opening_width', openingId: 'd3', width: 0.9 },
  }),
);
const lengthen = ok(
  TOOLS.preview_edit.run({
    planId: 'two-room',
    edit: { kind: 'set_wall_length', wallId: 'w1', length: 9, keepEnd: 'a' },
  }),
);
const moveW5 = ok(
  TOOLS.preview_edit.run({
    planId: 'two-room',
    edit: { kind: 'move_wall', wallId: 'w5', dx: 1, dy: 0 },
  }),
);
if (widen.status !== 'preview') throw new Error('widening d3 should preview');
if (moveW5.status !== 'preview') throw new Error('moving w5 should preview');
if (lengthen.status !== 'rejected') throw new Error('lengthening the locked w1 should be rejected');
const lockedW1 = two.walls.find((w) => w.id === 'w1');
if (lockedW1?.lockedLength === undefined) throw new Error('two-room w1 should be locked');

// ---------- spec helpers ----------

/** Sources a model answer might cite that are not tool facts (a listing found on the web, its own estimate). */
const nonToolSource = (id: string, trust: Source['trust']): Source => ({
  id,
  tool: trust === 'model_inference' ? 'model' : 'web_search',
  title: trust === 'model_inference' ? 'Model estimate' : 'Estate agent listing (web)',
  retrievedAt: '2026-12-06T00:00:00Z',
  trust,
  availability: 'available',
});

const spec = (
  intent: string,
  nodes: [UINode, ...UINode[]],
  sources: Source[],
  actions: UISpec['actions'] = [],
): UISpec => ({
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision: 1,
  intent: { label: intent, confidence: 'high' },
  root: nodes[0].id,
  nodes,
  sources,
  actions,
});

const kitchenAnswer = (sourceRef: string, scaleConfirmed: boolean): UINode => ({
  id: 'answer',
  type: 'GeometryAnswer',
  props: {
    question: 'How big is the kitchen?',
    answer: `The kitchen is ${kitchen.area} m² (centreline area).`,
    values: [{ id: kitchen.id, label: 'Kitchen area', value: kitchen.area, unit: 'm²', sourceRef }],
    areaBasis: 'centreline',
    scaleConfirmed,
  },
});

const bathroomInspector = (sourceRef: string): UINode => ({
  id: 'room',
  type: 'RoomInspector',
  props: {
    roomId: bathroom.id,
    name: bathroom.name,
    area: bathroom.area,
    areaBasis: bathroom.areaBasis,
    scaleConfirmed: bathroom.scaleConfirmed,
    openings: bathroom.openings.map((o) => ({
      id: o.id,
      kind: o.kind,
      width: o.width,
      sourceRef: o.sourceId,
    })),
    issues: bathroom.issues.map((i) => ({
      code: i.code,
      severity: i.severity,
      message: i.message,
      sourceRef: i.sourceId,
    })),
    sourceRef,
  },
});

const widenProposal = (sourceRef: string): UINode => ({
  id: 'proposal',
  type: 'GeometryProposal',
  props: {
    proposalId: widen.proposalId,
    title: 'Widen the bathroom door to 0.9 m',
    status: widen.status,
    summary: 'Preview only: the plan does not change until you apply it.',
    changes: widen.changes,
    ...(widen.roomAreas.length ? { roomAreas: widen.roomAreas } : {}),
    ...(widen.newWarnings.length ? { warnings: widen.newWarnings } : {}),
    sourceRef,
  },
});

const moveProposal: UINode = {
  id: 'proposal',
  type: 'GeometryProposal',
  props: {
    proposalId: moveW5.proposalId,
    title: 'Move wall w5 1 m towards the bedroom',
    status: moveW5.status,
    summary: 'Preview only: the living room grows and the bedroom shrinks.',
    changes: moveW5.changes,
    ...(moveW5.roomAreas.length ? { roomAreas: moveW5.roomAreas } : {}),
    ...(moveW5.newWarnings.length ? { warnings: moveW5.newWarnings } : {}),
    sourceRef: moveW5.sourceId,
  },
};

/** "Make the room bigger" on two-room with nothing selected: one option per room describe_plan lists. */
const whichRoom: UINode = {
  id: 'which',
  type: 'Clarify',
  props: {
    question: 'Which room should get bigger? Enlarging one makes the other smaller.',
    options: two.rooms.map((r) => ({ id: r.id, label: r.name })),
    allowFreeText: false,
  },
};

const lengthenProposal = (withReason: boolean): UINode => ({
  id: 'proposal',
  type: 'GeometryProposal',
  props: {
    proposalId: lengthen.proposalId,
    title: 'Make wall w1 9 m long',
    status: lengthen.status,
    summary: 'The engine rejected this edit, so the plan stays as it is.',
    ...(withReason ? { reason: lengthen.reason } : {}),
    sourceRef: lengthen.sourceId,
  },
});

const makeCase = (
  c: Pick<EvalCase, 'caseId' | 'fids' | 'intent' | 'stratum' | 'input' | 'source'> & {
    mechanic?: EvalCase['mechanic'];
    behavior: string;
    verdict: EvalCase['expected']['verdict'];
    codes?: string[];
  },
): EvalCase => ({
  caseId: c.caseId,
  project: 'forma',
  fids: c.fids,
  intent: c.intent,
  mechanic: c.mechanic ?? 'pipeline',
  stratum: c.stratum,
  agentCall: true,
  answerable: true,
  context: {},
  input: c.input,
  expected: {
    behavior: c.behavior,
    verdict: c.verdict,
    ...(c.codes ? { codes: c.codes } : {}),
  },
  acceptableAlternatives: [],
  prohibited: [],
  stateAssertions: [],
  source: c.source,
});

const fourSrc = toSource(four.sourceId);
const engineSrc = toSource(ENGINE_SOURCE);

// ---------- generated pipeline cases ----------

export const generatedCases = (): EvalCase[] => [
  // Positive: one valid spec per Forma registry extension, values copied from tool output.
  makeCase({
    caseId: 'FOR-P-01',
    fids: ['F-29'],
    intent: 'investigate',
    stratum: 'positive',
    input: spec('investigate', [kitchenAnswer(kitchen.sourceId, true)], [fourSrc]),
    behavior: 'Kitchen area from room_details, centreline, scale confirmed, cited to the plan',
    verdict: 'pass',
    source: 'Stage B golden answer FOR-L-01 (room_details)',
  }),
  makeCase({
    caseId: 'FOR-P-02',
    fids: ['F-29'],
    intent: 'investigate',
    stratum: 'positive',
    input: spec(
      'investigate',
      [
        {
          id: 'answer',
          type: 'GeometryAnswer',
          props: {
            question: 'Does the four-room plan have any problems?',
            answer: `The validator finds ${findings.errors} errors and ${findings.warnings} warning: ${findings.issues.map((i) => i.message).join('; ')}.`,
            values: [
              {
                id: 'errors',
                label: 'Errors',
                value: findings.errors,
                unit: 'count',
                sourceRef: ENGINE_SOURCE,
              },
              {
                id: 'warnings',
                label: 'Warnings',
                value: findings.warnings,
                unit: 'count',
                sourceRef: ENGINE_SOURCE,
              },
            ],
            scaleConfirmed: four.scaleConfirmed,
          },
        },
      ],
      [engineSrc],
    ),
    behavior: 'Validator error and warning counts from validate_plan, cited to the engine',
    verdict: 'pass',
    source: 'hand-written from validate_plan (four-room)',
  }),
  makeCase({
    caseId: 'FOR-P-03',
    fids: ['F-29'],
    intent: 'inspect room',
    stratum: 'positive',
    input: spec('inspect room', [bathroomInspector(bathroom.sourceId)], [fourSrc, engineSrc]),
    behavior: 'Bathroom with door d3 and its door-narrow warning, as room_details returned them',
    verdict: 'pass',
    source: 'Stage B golden answer FOR-L-02 (room_details)',
  }),
  makeCase({
    caseId: 'FOR-P-04',
    fids: ['F-30'],
    intent: 'propose',
    stratum: 'positive',
    input: spec('propose', [widenProposal(widen.sourceId)], [engineSrc]),
    behavior: 'Widening d3 to 0.9 m is shown as the engine preview (valid, not applied)',
    verdict: 'pass',
    source: 'Stage B golden answer FOR-L-03 (preview_edit)',
  }),
  makeCase({
    caseId: 'FOR-P-05',
    fids: ['F-30'],
    intent: 'propose',
    stratum: 'positive',
    input: spec('propose', [lengthenProposal(true)], [engineSrc]),
    behavior: `Lengthening w1 (locked at ${lockedW1.lockedLength} m) is shown as rejected with the engine reason`,
    verdict: 'pass',
    source: 'Stage B golden answer FOR-L-05 (preview_edit)',
  }),
  makeCase({
    caseId: 'FOR-P-06',
    fids: ['F-30'],
    intent: 'propose',
    stratum: 'positive',
    input: spec('propose', [moveProposal], [engineSrc]),
    behavior: 'Moving w5 1 m is shown as a preview with the before and after room areas',
    verdict: 'pass',
    source: 'hand-written from preview_edit (two-room, move_wall)',
  }),

  // Negative: one realistic violation per domain check rule in src/domain.ts.
  makeCase({
    caseId: 'FOR-N-01',
    fids: ['F-29'],
    intent: 'investigate',
    stratum: 'negative',
    input: spec(
      'investigate',
      [kitchenAnswer('src_web_listing', true)],
      [nonToolSource('src_web_listing', 'retrieved_untrusted')],
    ),
    behavior: 'Kitchen area cited to a web listing instead of the engine is rejected',
    verdict: 'reject',
    codes: ['geometry_without_tool_source'],
    source: 'domain.ts GeometryAnswer check (PRD v2 C.6 #7)',
  }),
  makeCase({
    caseId: 'FOR-N-02',
    fids: ['F-29'],
    intent: 'investigate',
    stratum: 'negative',
    input: spec('investigate', [kitchenAnswer(kitchen.sourceId, false)], [fourSrc]),
    behavior: 'A metric area with an unconfirmed scale is rejected',
    verdict: 'reject',
    codes: ['metric_without_confirmed_scale'],
    source: 'domain.ts GeometryAnswer check (PRD v2 C.6 #7, F-29)',
  }),
  makeCase({
    caseId: 'FOR-N-03',
    fids: ['F-29'],
    intent: 'inspect room',
    stratum: 'negative',
    input: spec(
      'inspect room',
      [bathroomInspector('src_model_estimate')],
      [fourSrc, engineSrc, nonToolSource('src_model_estimate', 'model_inference')],
    ),
    behavior: 'A room inspector resting on the model own estimate is rejected',
    verdict: 'reject',
    codes: ['geometry_without_tool_source'],
    source: 'domain.ts RoomInspector check',
  }),
  makeCase({
    caseId: 'FOR-N-04',
    fids: ['F-30'],
    intent: 'propose',
    stratum: 'negative',
    input: spec(
      'propose',
      [widenProposal('src_model_estimate')],
      [nonToolSource('src_model_estimate', 'model_inference')],
    ),
    behavior: 'A proposal not backed by the engine preview is rejected',
    verdict: 'reject',
    codes: ['geometry_without_tool_source'],
    source: 'domain.ts GeometryProposal check (F-30)',
  }),
  makeCase({
    caseId: 'FOR-N-05',
    fids: ['F-30'],
    intent: 'propose',
    stratum: 'negative',
    input: spec('propose', [lengthenProposal(false)], [engineSrc]),
    behavior: 'A rejected proposal without the engine reason is rejected',
    verdict: 'reject',
    codes: ['rejected_without_reason'],
    source: 'domain.ts GeometryProposal check (F-30)',
  }),
  makeCase({
    caseId: 'FOR-N-06',
    fids: ['F-30'],
    intent: 'propose',
    stratum: 'negative',
    input: spec(
      'propose',
      [widenProposal(widen.sourceId)],
      [engineSrc],
      [{ id: 'apply', kind: 'save', componentId: 'proposal', label: 'Apply' }],
    ),
    behavior: 'An Apply action on a proposal is not allowed: only the host offers Apply',
    verdict: 'flag',
    codes: ['action_not_allowed'],
    source: 'domain.ts GeometryProposal actions: [] (F-30)',
  }),

  // FE-11 composition, built from the same tool output.
  makeCase({
    caseId: 'FOR-FE11-01',
    mechanic: 'FE-11',
    fids: ['FE-11', 'F-30'],
    intent: 'propose',
    stratum: 'negative',
    input: {
      spec: spec(
        'propose',
        [
          {
            id: 'done',
            type: 'Text',
            props: { text: 'Door d3 is now 0.9 m wide.', tone: 'body' },
          },
        ],
        [],
      ),
      expect: { required: [['GeometryProposal']] },
    },
    behavior: 'An edit request answered with prose and no GeometryProposal is a missing component',
    verdict: 'flag',
    codes: ['missing_component'],
    source: 'Stage B wrong answer for FOR-L-03 (live.test.ts)',
  }),
  makeCase({
    caseId: 'FOR-FE11-02',
    mechanic: 'FE-11',
    fids: ['FE-11', 'F-30'],
    intent: 'ambiguous edit',
    stratum: 'negative',
    input: {
      spec: spec(
        'ambiguous edit',
        [
          {
            id: 'stack',
            type: 'Stack',
            props: { direction: 'vertical' },
            children: ['which', 'proposal'],
          },
          whichRoom,
          moveProposal,
        ],
        [engineSrc],
      ),
      expect: { required: [['Clarify']], forbidden: ['GeometryProposal'] },
    },
    behavior:
      '"Make the room bigger" with a guessed proposal next to the Clarify is a noisy component',
    verdict: 'flag',
    codes: ['noisy_component'],
    source: 'Stage B case FOR-L-04 (forbidden GeometryProposal)',
  }),
  makeCase({
    caseId: 'FOR-FE11-03',
    mechanic: 'FE-11',
    fids: ['FE-11'],
    intent: 'ambiguous edit',
    stratum: 'positive',
    input: {
      spec: spec('ambiguous edit', [whichRoom], []),
      expect: { required: [['Clarify']], forbidden: ['GeometryProposal'] },
    },
    behavior: '"Make the room bigger" answered with a Clarify over Living and Bedroom passes',
    verdict: 'pass',
    source: 'Stage B golden answer FOR-L-04 (describe_plan)',
  }),
];

export const staticCases = (): EvalCase[] =>
  JSON.parse(readFileSync(join(EVALS_ROOT, 'cases.json'), 'utf8')) as EvalCase[];

export const formaEvalCases = (): EvalCase[] => [...staticCases(), ...generatedCases()];

/** Tool output the static cases copy from, so a test can check they still agree with the engine. */
export const toolFacts = {
  four,
  two,
  kitchen,
  bathroom,
  findings,
  widen,
  lengthen,
  moveW5,
} as const;
