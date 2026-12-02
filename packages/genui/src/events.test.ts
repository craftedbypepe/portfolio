import { describe, expect, it } from 'vitest';
import { createRuntime, SurfaceStore, type UISpec } from './index.js';
import { validSpec } from './test/fixtures.js';

const rt = createRuntime();
const SESSION = 'ses_abcdef123456';

const setup = async (spec: UISpec = validSpec()) => {
  const store = new SurfaceStore(rt.registry);
  await store.put(SESSION, spec);
  return store;
};

let n = 0;
const event = (overrides: Record<string, unknown> = {}) => ({
  v: 1,
  eventId: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  sessionId: SESSION,
  surfaceId: 'main',
  revision: 1,
  componentId: 'cmp',
  actionId: 'a_add',
  payload: { itemId: 'a' },
  ts: '2026-12-01T10:00:00Z',
  ...overrides,
});

describe('SurfaceStore events (SF-04)', () => {
  it('accepts a declared action on the current revision', async () => {
    const store = await setup();
    expect(await store.handle(event())).toMatchObject({
      accepted: true,
      kind: 'compare_add',
      payload: { itemId: 'a' },
    });
  });

  it.each([
    ['envelope_invalid', { v: 2 }],
    ['unknown_surface', { surfaceId: 'other' }],
    // Another session cannot even see this surface: lookups are scoped by session.
    ['unknown_surface', { sessionId: 'ses_someoneelse99' }],
    ['stale_revision', { revision: 0 }],
    ['future_revision', { revision: 2 }],
    ['undeclared_action', { actionId: 'a_delete' }],
    ['action_component_mismatch', { componentId: 'gal' }],
    ['payload_invalid', { payload: { itemId: 'a', extra: true } }],
    ['unknown_item', { payload: { itemId: 'not-rendered' } }],
  ])('rejects %s', async (code, overrides) => {
    const store = await setup();
    expect(await store.handle(event(overrides))).toMatchObject({ accepted: false, code });
  });

  it('rejects a replayed event, including concurrent duplicates', async () => {
    const store = await setup();
    const e = event();
    const verdicts = await Promise.all([store.handle(e), store.handle(e), store.handle(e)]);
    expect(verdicts.filter((v) => v.accepted)).toHaveLength(1);
    expect(verdicts.filter((v) => !v.accepted && v.code === 'duplicate_event')).toHaveLength(2);
  });

  it('keeps two sessions with the same surface id apart', async () => {
    const store = await setup();
    await store.put('ses_othervisitor1', { ...validSpec(), revision: 5 });
    expect((await store.handle(event())).accepted).toBe(true);
    expect(
      (await store.handle(event({ sessionId: 'ses_othervisitor1', revision: 5 }))).accepted,
    ).toBe(true);
    expect(
      await store.handle(event({ sessionId: 'ses_othervisitor1', revision: 1 })),
    ).toMatchObject({ code: 'stale_revision' });
  });

  it('a rejected event does not burn its id', async () => {
    const store = await setup();
    const e = event({ payload: { itemId: 'nope' } });
    expect((await store.handle(e)).accepted).toBe(false);
    expect((await store.handle({ ...e, payload: { itemId: 'b' } })).accepted).toBe(true);
  });

  it('rejects events against a superseded revision after an update', async () => {
    const store = await setup();
    await store.put(SESSION, { ...validSpec(), revision: 2 });
    expect(await store.handle(event({ revision: 1 }))).toMatchObject({ code: 'stale_revision' });
    expect((await store.handle(event({ revision: 2 }))).accepted).toBe(true);
    await expect(store.put(SESSION, { ...validSpec(), revision: 2 })).rejects.toThrow(
      /non-monotonic/,
    );
  });

  it('a single-entity Card may only reference itself', async () => {
    const spec = validSpec();
    spec.nodes[0]!.children!.push('card');
    spec.nodes.push({ id: 'card', type: 'Card', props: { title: 'One work' } });
    spec.actions.push({ id: 'a_save', kind: 'save', componentId: 'card', label: 'Save' });
    const store = await setup(spec);
    const base = { componentId: 'card', actionId: 'a_save' };
    expect((await store.handle(event({ ...base, payload: { itemId: 'card' } }))).accepted).toBe(
      true,
    );
    expect(await store.handle(event({ ...base, payload: { itemId: 'w1' } }))).toMatchObject({
      code: 'unknown_item',
    });
  });
});
