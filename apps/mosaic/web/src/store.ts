// Mosaic harness state (Zustand). Flow per message: route → local op (no agent call, FE-02) or recorded
// playback through the genui stream assembler → settle → render → contextual state update. Actions are checked
// by the same SurfaceStore the server uses before they change state.
import {
  MemorySurfaceStateStore,
  readNdjson,
  settleStream,
  SurfaceStore,
  type UIAction,
  type UISpec,
} from '@portfolio/genui';
import { noRecordingSpec, playFixture } from '@portfolio/demo';
import {
  applyLocal,
  compose,
  INITIAL_STATE,
  mosaicRuntime,
  nextState,
  requestFor,
  route,
  SIGNATURE_JOURNEY,
  type MosaicState,
} from '@portfolio/mosaic-core';
import { create } from 'zustand';
import { library } from './recorded';

export const runtime = mosaicRuntime();
const SESSION = 'ses_localharness01';
const SUGGESTIONS = SIGNATURE_JOURNEY.map((m, i) => ({ id: `step-${i + 1}`, label: m }));

interface Store {
  surface: UISpec | null;
  history: { surface: UISpec; state: MosaicState }[];
  state: MosaicState;
  streaming: boolean;
  announcement: string;
  recordedAt: string | null;
  lastRouting: { intent: string; agentCall: boolean } | null;
  events: SurfaceStore;
  ask(message: string): Promise<void>;
  act(action: UIAction, payload: unknown): Promise<void>;
  back(): void;
  reset(): void;
}

let revision = 0;
const stamp = (spec: UISpec): UISpec => ({ ...spec, surfaceId: 'main', revision: ++revision });

export const useMosaic = create<Store>((set, get) => {
  // `previous` is the surface the user saw when they asked: during streaming, `surface` holds previews instead.
  const commit = async (
    spec: UISpec,
    state: MosaicState,
    announcement: string,
    recordedAt: string | null,
    previous: { surface: UISpec | null; state: MosaicState },
  ) => {
    const { history, events } = get();
    const { surface, state: before } = previous;
    await events.put(SESSION, spec);
    set({
      surface: spec,
      state,
      streaming: false,
      announcement,
      recordedAt,
      history: surface ? [...history, { surface, state: before }] : history,
    });
  };

  return {
    surface: null,
    history: [],
    state: INITIAL_STATE,
    streaming: false,
    announcement: '',
    recordedAt: null,
    lastRouting: null,
    events: new SurfaceStore(runtime.registry, new MemorySurfaceStateStore()),

    async ask(message) {
      const { state, surface } = get();
      const previous = { surface, state };
      const r = route(message, state);
      set({ lastRouting: { intent: r.intent, agentCall: r.agentCall } });
      if (r.intent === 'navigate') {
        if (r.op === 'back') return get().back();
        if (r.op === 'reset') return get().reset();
        if (!surface || !r.op) return set({ announcement: 'Nothing to sort or filter yet.' });
        return commit(
          stamp(applyLocal(surface, r.op)),
          state,
          `Updated locally: ${message}`,
          get().recordedAt,
          previous,
        );
      }
      if (r.intent === 'investigate') {
        const spec = compose(r, state);
        return spec
          ? commit(stamp(spec), state, 'Showing sources', null, previous)
          : set({ announcement: 'No sources to show yet.' });
      }
      const found = await library.lookup(requestFor(message, state), new Date());
      if (found.kind !== 'recorded') {
        const spec = stamp(noRecordingSpec('main', SUGGESTIONS));
        return commit(
          spec,
          state,
          found.kind === 'expired'
            ? 'That recording has expired.'
            : 'No recording for that request.',
          null,
          previous,
        );
      }
      set({ streaming: true, announcement: '' });
      const result = await readNdjson(
        playFixture(found.fixture, { now: new Date(), speed: 2 }),
        runtime.assembler((preview) =>
          set({ surface: { ...preview, surfaceId: 'main', revision: revision + 1 } }),
        ),
      );
      const settled = settleStream(runtime.registry, result, surface);
      if (settled.outcome === 'fallback') {
        set({
          streaming: false,
          surface,
          announcement: 'Update interrupted. Your previous view is unchanged.',
        });
        return;
      }
      await commit(
        stamp(settled.spec),
        nextState(state, r, settled.spec),
        `Updated: ${settled.spec.intent.label}`,
        found.fixture.recordedAt,
        previous,
      );
    },

    async act(action, payload) {
      const { surface, events, state } = get();
      if (!surface) return;
      const verdict = await events.handle({
        v: 1,
        eventId: crypto.randomUUID(),
        sessionId: SESSION,
        surfaceId: surface.surfaceId,
        revision: surface.revision,
        componentId: action.componentId,
        actionId: action.id,
        payload,
        ts: new Date().toISOString(),
      });
      if (!verdict.accepted) return set({ announcement: `Action refused (${verdict.code}).` });
      const p = payload as { itemId?: string; optionId?: string };
      switch (action.kind) {
        case 'compare_add':
        case 'select': {
          const id = p.itemId ?? '';
          const selection = state.selection.includes(id)
            ? state.selection
            : [...state.selection, id].slice(-4);
          return set({
            state: { ...state, selection },
            announcement: `Selected ${id}. Selection: ${selection.length}.`,
          });
        }
        case 'save':
          return set({ announcement: 'Saved for this session.' });
        case 'refine':
          return get().ask(
            action.componentId === 'board' ? 'Move it towards contemporary works' : action.label,
          );
        case 'clarify_answer': {
          const step = SUGGESTIONS.find((s) => s.id === p.optionId);
          if (step) return get().ask(step.label);
          if (p.optionId === 'bauhaus') return get().ask('Show me Bauhaus');
          return get().ask(`Tell me about ${p.optionId ?? ''}`);
        }
      }
    },

    back() {
      const { history, events } = get();
      const prev = history.at(-1);
      if (!prev) return set({ announcement: 'Nothing to go back to.' });
      // Back restores the exact previous composition and state (F-08). It gets a new revision so actions on the
      // restored view are not rejected as stale by the event store.
      const restored = stamp(prev.surface);
      void events.put(SESSION, restored);
      set({
        surface: restored,
        state: prev.state,
        history: history.slice(0, -1),
        announcement: `Back: ${prev.surface.intent.label}`,
      });
    },

    reset() {
      set({
        surface: null,
        history: [],
        state: INITIAL_STATE,
        announcement: 'Reset. Start again from an entry.',
        recordedAt: null,
      });
    },
  };
});
