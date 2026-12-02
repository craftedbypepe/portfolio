import { describe, expect, it } from 'vitest';
import {
  applyLocal,
  compose,
  INITIAL_STATE,
  mosaicRuntime,
  nextState,
  route,
  SIDE_SCENARIOS,
  SIGNATURE_JOURNEY,
  type MosaicState,
} from './index.js';
import type { UISpec } from '@portfolio/genui';

const rt = mosaicRuntime();

function runJourney(messages: readonly string[]) {
  let state: MosaicState = INITIAL_STATE;
  const steps: { message: string; intent: string; spec: UISpec | null; state: MosaicState }[] = [];
  for (const message of messages) {
    const r = route(message, state);
    const spec = compose(r, state);
    state = nextState(state, r, spec);
    steps.push({ message, intent: r.intent, spec, state });
  }
  return steps;
}

describe('Mosaic signature journey (PRD v2 §F) through the shared runtime', () => {
  const steps = runJourney(SIGNATURE_JOURNEY);

  it('routes each step to the PRD intent', () => {
    expect(steps.map((s) => s.intent)).toEqual([
      'discover',
      'understand',
      'compare',
      'connect',
      'curate',
      'refine',
    ]);
  });

  it('every composition passes the shared validator first time', () => {
    for (const s of steps) {
      const v = rt.validate(s.spec);
      expect(v.ok, `${s.message}: ${v.ok ? '' : JSON.stringify(v.issues)}`).toBe(true);
    }
  });

  it('I05: compare → refine keeps the selection; I11: curate → refine keeps the theme', () => {
    expect(steps[2]?.state.selection).toEqual(['breuer', 'japanese-furniture']);
    expect(steps[5]?.state.selection).toEqual(steps[2]?.state.selection);
    expect(steps[4]?.state.theme).toBe('Honest materials and reduced form');
    expect(steps[5]?.state.theme).toBe(steps[4]?.state.theme);
    const theme = (s: UISpec | null) =>
      s?.nodes.find((n) => n.type === 'ExhibitionBoard')?.props['theme'];
    expect(theme(steps[5]?.spec ?? null)).toBe(theme(steps[4]?.spec ?? null));
  });

  it('F-06 / PC-05: no thematic link or contemporary addition is shown as documented', () => {
    const all = steps.flatMap((s) => s.spec?.nodes ?? []);
    const rels = all
      .filter((n) => n.type === 'RelationList')
      .flatMap((n) => n.props['relations'] as { id: string; kind: string }[]);
    expect(rels.find((r) => r.id === 'r5')?.kind).toBe('thematic');
    const exhibits = all
      .filter((n) => n.type === 'ExhibitionBoard')
      .flatMap((n) => n.props['exhibits'] as { id: string; claimKind: string }[]);
    for (const e of exhibits.filter((x) => ['sk4', 'vitsoe-606'].includes(x.id)))
      expect(e.claimKind).toBe('thematic');
  });

  it('a documented relation without a tool_fact source is rejected by the Mosaic rule', () => {
    const spec = steps[3]?.spec as UISpec;
    const forged = {
      ...spec,
      sources: spec.sources.map((s) => ({ ...s, trust: 'model_inference' as const })),
    };
    const v = rt.validate(forged);
    expect(v.ok ? [] : v.issues.map((i) => i.code)).toContain('documented_without_tool_source');
  });
});

describe('alternatives and failures', () => {
  const [albers, influence, ticket] = runJourney(SIDE_SCENARIOS);
  it('ambiguous "Albers" asks which one (F-09)', () => {
    expect(albers?.intent).toBe('ambiguous');
    expect(albers?.spec?.nodes[0]?.type).toBe('Clarify');
  });
  it('"Did Breuer influence Yanagi?" answers "no documented link" instead of guessing', () => {
    expect(influence?.intent).toBe('connect');
    expect(JSON.stringify(influence?.spec)).toContain('No documented link');
    expect(rt.validate(influence?.spec).ok).toBe(true);
  });
  it('booking is unsupported, with alternatives', () => {
    expect(ticket?.spec?.nodes[0]?.type).toBe('LimitationNotice');
  });
});

describe('FE-02: local navigation never calls the agent', () => {
  it.each([
    ['Sort by date', 'sort-date'],
    ['Only works with images', 'with-images'],
    ['back', 'back'],
  ])('%s → navigate (%s)', (msg, op) => {
    expect(route(msg, INITIAL_STATE)).toMatchObject({ intent: 'navigate', agentCall: false, op });
  });
  it('semantic narrowing is refine, which does call the agent', () => {
    expect(route('Make it more contemporary', INITIAL_STATE)).toMatchObject({
      intent: 'refine',
      agentCall: true,
    });
  });
  it('local operations produce valid surfaces', () => {
    const spec = compose(route('Show me Bauhaus', INITIAL_STATE), INITIAL_STATE) as UISpec;
    const sorted = applyLocal(spec, 'sort-date');
    expect(rt.validate(sorted).ok).toBe(true);
    const years = (
      sorted.nodes.find((n) => n.type === 'WorkGallery')?.props['works'] as { year: number }[]
    ).map((w) => w.year);
    expect(years).toEqual([...years].sort((a, b) => a - b));
    // No work in the Phase 4 fixture has a tier-1 image, so the filter shows an honest note, still valid.
    expect(rt.validate(applyLocal(spec, 'with-images')).ok).toBe(true);
  });
});
