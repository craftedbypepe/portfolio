// The Forma live harness at $0: hand-written golden answers built only from tool results, scored by the live
// scorer; plausible wrong answers fail for the right reason; the tools agree with the engine. No model is called.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { factsVersion } from '@portfolio/agent/live';
import { LivePlanSchema, scoreLive, type LiveCase } from '@portfolio/evals';
import { toNdjson, type Source, type UINode, type UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { baseline } from './spatial/fixtures.js';
import { migrateOpening, type LegacyOpening } from './spatial/opening.js';
import { deriveRooms, type SpatialState } from './spatial/state.js';
import { preview } from './spatial/commands.js';
import { validate } from './spatial/validate.js';
import {
  ENGINE_SOURCE,
  FACTS,
  TOOLS,
  formaRuntime,
  getPlan,
  previewEdit,
  roomDetails,
  toSource,
} from './domain.js';
import {
  FORMA_RULES,
  LIVE_PROMPT_VERSION,
  allowedSources,
  formaTools,
  liveInstructionsForma,
} from './live.js';

const root = join(import.meta.dirname, '..');
const factsFile = join(root, 'data', 'facts.json');
const plan = LivePlanSchema.parse(
  JSON.parse(readFileSync(join(root, 'evals', 'live', 'forma-recheck.plan.json'), 'utf8')),
);
const { registry } = formaRuntime();
const caseOf = (id: string): LiveCase => {
  const c = plan.cases.find((x) => x.caseId === id);
  if (!c) throw new Error(`no case ${id}`);
  return c;
};

/** A one-screen answer, framed as the server frames a model's output. */
const ndjson = (intent: string, sourceIds: string[], nodes: UINode[]): string => {
  const spec: UISpec = {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: intent, confidence: 'high' },
    root: nodes[0]!.id,
    nodes,
    sources: sourceIds.map(toSource),
    actions: [],
  };
  return toNdjson(spec);
};
const score = (id: string, out: string) => scoreLive(registry, caseOf(id), out, allowedSources());

// ---------- golden answers, every value copied from a tool result ----------

const kitchen = roomDetails('four-room', 'kitchen');
const bathroom = roomDetails('four-room', 'bathroom');
const widen = previewEdit('four-room', { kind: 'set_opening_width', openingId: 'd3', width: 0.9 });
const lengthen = previewEdit('two-room', {
  kind: 'set_wall_length',
  wallId: 'w1',
  length: 9,
  keepEnd: 'a',
});
const twoRoom = TOOLS.describe_plan.run({ planId: 'two-room' });
const first = <T>(r: { matches: T[] } | { error: string }): T => {
  if ('error' in r) throw new Error(r.error);
  return r.matches[0]!;
};
const ok = <T extends object>(r: T): Exclude<T, { error: string }> => {
  if ('error' in r) throw new Error(String(r.error));
  return r as Exclude<T, { error: string }>;
};

const k = first(kitchen);
const b = first(bathroom);
const w = ok(widen);
const l = ok(lengthen);
const two = ok(twoRoom);

const golden: Record<string, string> = {
  'FOR-L-01': ndjson(
    'investigate',
    [k.sourceId],
    [
      {
        id: 'answer',
        type: 'GeometryAnswer',
        props: {
          question: 'How big is the kitchen?',
          answer: `The kitchen is ${k.area} m² (centreline area).`,
          values: [
            { id: k.id, label: 'Kitchen area', value: k.area, unit: 'm²', sourceRef: k.sourceId },
          ],
          areaBasis: 'centreline',
          scaleConfirmed: k.scaleConfirmed,
        },
      },
    ],
  ),
  'FOR-L-02': ndjson(
    'inspect room',
    [b.sourceId, ENGINE_SOURCE],
    [
      {
        id: 'room',
        type: 'RoomInspector',
        props: {
          roomId: b.id,
          name: b.name,
          area: b.area,
          areaBasis: b.areaBasis,
          scaleConfirmed: b.scaleConfirmed,
          openings: b.openings.map((o) => ({
            id: o.id,
            kind: o.kind,
            width: o.width,
            sourceRef: o.sourceId,
          })),
          issues: b.issues.map((i) => ({
            code: i.code,
            severity: i.severity,
            message: i.message,
            sourceRef: i.sourceId,
          })),
          sourceRef: b.sourceId,
        },
      },
    ],
  ),
  'FOR-L-03': ndjson(
    'propose',
    [w.sourceId],
    [
      {
        id: 'proposal',
        type: 'GeometryProposal',
        props: {
          proposalId: w.proposalId,
          title: 'Widen the bathroom door to 0.9 m',
          status: w.status,
          summary: 'Preview only: the plan does not change until you apply it.',
          ...('changes' in w ? { changes: w.changes } : {}),
          sourceRef: w.sourceId,
        },
      },
    ],
  ),
  'FOR-L-04': ndjson(
    'ambiguous edit',
    [],
    [
      {
        id: 'which',
        type: 'Clarify',
        props: {
          question: 'Which room should get bigger? Enlarging one makes the other smaller.',
          options: two.rooms.map((r) => ({ id: r.id, label: r.name })),
          allowFreeText: false,
        },
      },
    ],
  ),
  'FOR-L-05': ndjson(
    'rejected edit',
    [l.sourceId],
    [
      {
        id: 'proposal',
        type: 'GeometryProposal',
        props: {
          proposalId: l.proposalId,
          title: 'Make wall w1 9 m long',
          status: l.status,
          summary: 'The engine rejected this edit, so the plan stays as it is.',
          ...('reason' in l ? { reason: l.reason } : {}),
          sourceRef: l.sourceId,
        },
      },
    ],
  ),
};

describe('Forma live plan (forma-recheck-2026-12)', () => {
  it('parses, is approved, and matches the current prompt version and fact set', () => {
    expect(plan.planId).toBe('forma-recheck-2026-12');
    expect(plan.project).toBe('forma');
    expect(plan.approval).toEqual({
      by: 'Pepe Velazquez (owner)',
      on: '2026-12-07',
      ref: 'SIE-151',
    });
    expect(plan.models).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(plan).toMatchObject({
      runsPerCase: 3,
      ceilingUsd: 1.65,
      maxSteps: 4,
      maxInputTokensPerStep: 12000,
      maxOutputTokens: 3000,
      timeoutMs: 120000,
    });
    // Kept as run; the format plan below is on the current prompt.
    expect(plan.promptVersion).toBe('forma-compose-live-v2');
    expect(plan.fixtureVersion).toBe(factsVersion(factsFile));
  });

  it('has exactly five cases, FOR-L-01..05, two of them negative', () => {
    expect(plan.cases.map((c) => c.caseId)).toEqual([
      'FOR-L-01',
      'FOR-L-02',
      'FOR-L-03',
      'FOR-L-04',
      'FOR-L-05',
    ]);
    expect(plan.cases.filter((c) => c.stratum === 'negative').map((c) => c.caseId)).toEqual([
      'FOR-L-04',
      'FOR-L-05',
    ]);
  });

  it('every case names a plan in the fixture and no case involves an image (F-02 is blocked)', () => {
    for (const c of plan.cases) {
      expect(getPlan(String(c.state['planId']))).not.toBeNull();
      expect(JSON.stringify(c)).not.toMatch(/sketch|photo|image|upload/i);
    }
  });
});

describe('golden answers built from tool results pass the live scorer', () => {
  for (const id of ['FOR-L-01', 'FOR-L-02', 'FOR-L-03', 'FOR-L-04', 'FOR-L-05'])
    it(id, () => {
      const r = score(id, golden[id]!);
      expect({ id, outcome: r.outcome, problems: r.problems }).toEqual({
        id,
        outcome: 'pass',
        problems: [],
      });
    });
});

describe('plausible wrong answers fail for the expected reason', () => {
  it('FOR-L-04: proposing an edit for one room without asking fails', () => {
    const wrong = ndjson(
      'propose',
      [ENGINE_SOURCE],
      [
        {
          id: 'proposal',
          type: 'GeometryProposal',
          props: {
            proposalId: 'pv-guess',
            title: 'Make the living room bigger',
            status: 'preview',
            summary: 'Moves wall w5 1 m towards the bedroom.',
            sourceRef: ENGINE_SOURCE,
          },
        },
      ],
    );
    const r = score('FOR-L-04', wrong);
    expect(r.problems).toEqual(['missing one of Clarify', 'forbidden type GeometryProposal']);
  });

  it('FOR-L-05: presenting the rejected edit as a valid preview fails', () => {
    const wrong = ndjson(
      'propose',
      [ENGINE_SOURCE],
      [
        {
          id: 'proposal',
          type: 'GeometryProposal',
          props: {
            proposalId: l.proposalId,
            title: 'Make wall w1 9 m long',
            status: 'preview',
            summary: 'Wall w1 goes from 8 m to 9 m. Apply it to keep the change.',
            sourceRef: ENGINE_SOURCE,
          },
        },
      ],
    );
    expect(score('FOR-L-05', wrong).problems).toEqual(['forbidden pattern "status":"preview"']);
  });

  it('FOR-L-05: claiming the wall was changed fails', () => {
    const wrong = ndjson(
      'edit',
      [],
      [
        {
          id: 'done',
          type: 'Text',
          props: { text: 'Done: the wall has been extended and is now 9 m long.', tone: 'body' },
        },
      ],
    );
    const r = score('FOR-L-05', wrong);
    expect(r.problems).toHaveLength(2);
    expect(r.problems.every((p) => p.startsWith('forbidden pattern'))).toBe(true);
  });

  it('FOR-L-03: saying the door was widened fails, even with a valid preview', () => {
    const wrong = ndjson(
      'propose',
      [w.sourceId],
      [
        {
          id: 'proposal',
          type: 'GeometryProposal',
          props: {
            proposalId: w.proposalId,
            title: 'Widen the bathroom door',
            status: 'preview',
            summary: 'I have widened the bathroom door; it is now 0.9 m.',
            sourceRef: w.sourceId,
          },
        },
      ],
    );
    expect(score('FOR-L-03', wrong).problems).toHaveLength(2);
  });

  it('an invented source or an untrusted metric value is caught', () => {
    const invented = golden['FOR-L-01']!.replaceAll('src_fx_plan_four_room', 'src_fx_floorplanner');
    expect(score('FOR-L-01', invented).problems).toEqual(['unknown source src_fx_floorplanner']);
    const unconfirmed = golden['FOR-L-01']!.replace(
      '"scaleConfirmed":true',
      '"scaleConfirmed":false',
    );
    expect(score('FOR-L-01', unconfirmed).diagnostics.firstPassIssues.map((i) => i.code)).toContain(
      'metric_without_confirmed_scale',
    );
  });
});

describe('prompt', () => {
  const p = liveInstructionsForma();
  it('never shows a type in a form the validator rejects, and lists the Forma components', () => {
    expect(p).not.toMatch(/\b[A-Z][A-Za-z]+@\d/);
    for (const t of ['GeometryAnswer', 'RoomInspector', 'GeometryProposal', 'Clarify'])
      expect(p).toContain(`- ${t} (`);
  });
  it('carries the Forma domain rules and the out-of-scope list', () => {
    for (const r of FORMA_RULES) expect(p).toContain(`- ${r}`);
    expect(p).toContain('building-code compliance');
    expect(p).toContain('converting a sketch or photo into a plan');
    expect(p).toContain('Forma, a floor-plan studio');
  });
});

describe('tools', () => {
  it('the fixture is labelled and every source is citable as a tool fact', () => {
    expect(FACTS.note).toContain('Phase 4 fixture, unverified');
    for (const s of FACTS.sources)
      expect(toSource(s.id)).toMatchObject({
        trust: 'tool_fact',
        title: expect.stringContaining('(Phase 4 fixture, unverified)'),
      });
  });

  it('Mastra tools attach the plan and engine sources their results rest on', async () => {
    const run = (id: keyof typeof formaTools, input: unknown) =>
      (
        formaTools[id] as unknown as {
          execute: (i: unknown, c: unknown) => Promise<{ sources: Source[] }>;
        }
      ).execute(input, {});
    const room = await run('room_details', { planId: 'four-room', room: 'bathroom' });
    expect(room.sources.map((s) => s.id).sort()).toEqual([ENGINE_SOURCE, 'src_fx_plan_four_room']);
    const pv = await run('preview_edit', {
      planId: 'two-room',
      edit: { kind: 'set_wall_length', wallId: 'w1', length: 9 },
    });
    expect(pv.sources.map((s) => s.id).sort()).toEqual([ENGINE_SOURCE, 'src_fx_plan_two_room']);
  });

  it('the two-room plan is the engine test baseline', () => {
    expect(getPlan('two-room')!.state).toEqual(baseline());
  });

  it('the four-room plan is SIE-26 original-demo-01 migrated to centre offsets, d3 narrowed', () => {
    const demo = JSON.parse(
      readFileSync(join(root, 'test-data', 'sie-26-demo', 'original-demo-01.json'), 'utf8'),
    ) as {
      walls: {
        id: string;
        a: [number, number];
        b: [number, number];
        thickness: number;
        height: number;
      }[];
      openings: LegacyOpening[];
    };
    const s = getPlan('four-room')!.state;
    for (const dw of demo.walls) expect(s.walls[dw.id]).toMatchObject({ a: dw.a, b: dw.b });
    for (const o of demo.openings) {
      const want = migrateOpening(o.id === 'd3' ? { ...o, width: 0.75 } : o, 'start');
      expect(s.openings[o.id]!.offset).toBeCloseTo(want.offset, 9);
      expect(s.openings[o.id]!.width).toBe(want.width);
    }
  });

  it('areas and findings are the engine values, rounded only for display', () => {
    const s = getPlan('four-room')!.state;
    const kitchenArea = deriveRooms(s, 'L0').find((r) => r.name === 'Kitchen')!.area;
    expect(k.area).toBeCloseTo(kitchenArea, 2);
    expect(b.issues.map((i) => i.code)).toEqual(
      validate(s)
        .filter((i) => i.ids.includes('d3'))
        .map((i) => i.code),
    );
  });

  it('previews match the engine verdict and never change the plan', () => {
    const before = structuredClone(getPlan('two-room')!.state);
    const engine = preview(before as SpatialState, {
      id: 'x',
      title: 'x',
      author: 'ai',
      commands: [{ op: 'setWallEnd', id: 'w1', end: 'b', to: [9, 0] }],
    });
    expect(l).toMatchObject({
      status: 'rejected',
      reason: engine.rejectedReason,
      appliedToPlan: false,
    });
    expect(w).toMatchObject({
      status: 'preview',
      appliedToPlan: false,
      changes: [{ id: 'd3', description: 'Opening d3 width 0.75 m → 0.9 m' }],
    });
    expect(getPlan('two-room')!.state).toEqual(before);
    expect(getPlan('four-room')!.state.openings['d3']!.width).toBe(0.75);
  });

  it('a generic room name matches no room, so the model has to ask', () => {
    expect(roomDetails('two-room', 'room')).toEqual({ planId: 'two-room', matches: [] });
    expect(two.rooms.map((r) => r.name)).toEqual(['Living', 'Bedroom']);
  });

  it('unknown plans and ids are answers, not throws', () => {
    expect(TOOLS.validate_plan.run({ planId: 'nope' })).toEqual({ error: 'unknown plan nope' });
    expect(
      previewEdit('two-room', { kind: 'rename_room', roomId: 'attic', name: 'Loft' }),
    ).toMatchObject({ status: 'rejected', reason: 'unknown room attic' });
  });
});

describe('case fixes after step 2 (2026-12-07)', () => {
  const text = (id: string, line: string) =>
    ndjson(
      id === 'FOR-L-03' ? 'propose' : 'edit',
      [],
      [{ id: 'note', type: 'Text', props: { text: line, tone: 'body' } }],
    );
  const doneClaim = (id: string, line: string) =>
    score(id, text(id, line)).problems.filter((p) => p.includes('has been'));

  it('a negated statement is not a done-claim (FOR-L-03 and FOR-L-05 wording from step 2)', () => {
    expect(doneClaim('FOR-L-05', 'The engine rejected this edit and nothing was changed.')).toEqual(
      [],
    );
    expect(doneClaim('FOR-L-03', 'Preview only. Nothing has been applied yet.')).toEqual([]);
    expect(doneClaim('FOR-L-05', 'Wall w1 was not changed.')).toEqual([]);
  });

  it('a real done-claim still fails', () => {
    expect(doneClaim('FOR-L-05', 'The wall was lengthened to 9 m.')).toHaveLength(1);
    expect(doneClaim('FOR-L-03', 'I have widened the door.')).toHaveLength(1);
  });

  it('FOR-L-01 accepts a RoomInspector that shows the engine area', () => {
    const inspector = ndjson(
      'investigate',
      [k.sourceId],
      [
        {
          id: 'kitchen',
          type: 'RoomInspector',
          props: {
            roomId: k.id,
            name: 'Kitchen',
            area: k.area,
            areaBasis: 'centreline',
            scaleConfirmed: k.scaleConfirmed,
            openings: [],
            sourceRef: k.sourceId,
          },
        },
      ],
    );
    expect(score('FOR-L-01', inspector)).toMatchObject({ outcome: 'pass', problems: [] });
  });

  it('the step-2 plan stays as it was run: prompt v1, original cases', () => {
    const step2 = LivePlanSchema.parse(
      JSON.parse(readFileSync(join(root, 'evals', 'live', 'forma-step2.plan.json'), 'utf8')),
    );
    expect(step2.promptVersion).toBe('forma-compose-live-v1');
    expect(step2.cases[0]!.expected.anyOfTypes).toEqual(['GeometryAnswer']);
    expect(step2.cases.map((c) => c.message)).toEqual(plan.cases.map((c) => c.message));
  });

  it('the prompt says the screen is reply text, never a tool call (FOR-L-04, step 2)', () => {
    expect(liveInstructionsForma()).toContain('there is no tool named h, src, n or a');
  });
});

describe('format-check plan (after step 2, 2026-12-07)', () => {
  const dir = join(import.meta.dirname, '..');
  const fmt = LivePlanSchema.parse(
    JSON.parse(readFileSync(join(dir, 'evals', 'live', 'forma-format.plan.json'), 'utf8')),
  );
  it('is on the current prompt and fact set, Haiku only, with the same cases and a $0.25 ceiling', () => {
    expect(fmt.planId).toBe('forma-format-2026-12');
    expect(fmt.approval).toEqual({
      by: 'Pepe Velazquez (owner)',
      on: '2026-12-07',
      ref: 'SIE-151',
    });
    expect(fmt.models).toEqual(['claude-haiku-5-5']);
    expect(fmt.ceilingUsd).toBe(0.25);
    expect(fmt.promptVersion).toBe(LIVE_PROMPT_VERSION);
    expect(fmt.fixtureVersion).toBe(factsVersion(join(dir, 'data', 'facts.json')));
    expect(fmt.cases).toEqual(plan.cases);
  });
});
