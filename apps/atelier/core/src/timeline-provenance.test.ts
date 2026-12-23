// SIE-192 (F-05/F-12): GenerationTimeline events must match recorded FACTS.events exactly (id, date, eventType,
// label, sourceRef). Recorded fixture only: goldens come from lineTimeline, no live calls.
import { withSources } from '@portfolio/agent/live';
import { describe, expect, it } from 'vitest';
import { atelierRuntime, FACTS, lineTimeline, toSource } from './domain.js';

const runtime = atelierRuntime();
const timeline = lineTimeline('Lamborghini')!;
const { sources } = withSources(timeline, toSource);

type Ev = { id: string; date: string; eventType: string; label: string; sourceRef: string };
const golden = (): Ev[] =>
  timeline.events.map((e) => ({
    id: e.id,
    date: e.date,
    eventType: e.eventType,
    label: e.label,
    sourceRef: e.sourceId,
  }));

const issues = (events: Ev[], title = 'Any free-form title', srcs = sources) => {
  const r = runtime.validate({
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'trace', confidence: 'high' },
    root: 'main',
    nodes: [{ id: 'main', type: 'GenerationTimeline', props: { title, events } }],
    sources: srcs,
    actions: [],
  });
  return r.ok ? [] : r.issues.map((i) => ({ code: i.code, path: i.path.replace(/^main\./, '') }));
};
const codes = (events: Ev[]) => issues(events).map((i) => i.code);
const byId = (id: string) => golden().find((e) => e.id === id)!;

describe('GenerationTimeline provenance (SIE-192)', () => {
  it('accepts the lineTimeline output, a free-form title, and valid subsets in any order', () => {
    expect(golden().length).toBeGreaterThan(2);
    expect(issues(golden())).toEqual([]);
    expect(issues(golden(), 'A different title entirely')).toEqual([]);
    expect(issues([byId('ev-lp400-debut')])).toEqual([]);
    expect(issues(golden().reverse())).toEqual([]);
  });

  it('rejects unknown event ids', () => {
    const forged = { ...byId('ev-miura-debut'), id: 'ev-invented' };
    expect(issues([forged])).toEqual([{ code: 'unknown_timeline_event', path: 'events.0.id' }]);
  });

  it('rejects repeated ids, but only the repeat', () => {
    const e = byId('ev-miura-debut');
    expect(issues([e, e])).toEqual([{ code: 'duplicate_timeline_event', path: 'events.1.id' }]);
  });

  it('allows distinct recorded events that share a date', () => {
    const a = FACTS.events.find((x) =>
      FACTS.events.some((y) => y.id !== x.id && y.date === x.date && y.lineId === x.lineId),
    );
    if (!a) return; // fixture has no same-date pair: nothing to assert beyond the golden
    const b = FACTS.events.find(
      (y) => y.id !== a.id && y.date === a.date && y.lineId === a.lineId,
    )!;
    const toEv = (e: (typeof FACTS.events)[number]): Ev => ({
      id: e.id,
      date: e.date,
      eventType: e.eventType,
      label: e.label,
      sourceRef: e.sourceId,
    });
    expect(issues([toEv(a), toEv(b)])).toEqual([]);
  });

  it('rejects a forged date and a forged event type', () => {
    const e = byId('ev-countach-concept');
    expect(issues([{ ...e, date: '1972' }])).toEqual([
      { code: 'timeline_event_mismatch', path: 'events.0.date' },
    ]);
    expect(issues([{ ...e, eventType: 'debut' }])).toEqual([
      { code: 'timeline_event_mismatch', path: 'events.0.eventType' },
    ]);
    expect(issues([{ ...e, date: '1971-06' }])).toEqual([
      { code: 'timeline_event_mismatch', path: 'events.0.date' },
    ]);
  });

  it('rejects a wrong variant label', () => {
    const e = byId('ev-lp400-debut');
    expect(issues([{ ...e, label: 'Countach LP500S debut' }])).toEqual([
      { code: 'timeline_event_mismatch', path: 'events.0.label' },
    ]);
  });

  it('rejects a swapped genuine source', () => {
    const e = byId('ev-miura-debut');
    const other = timeline.events.find((x) => x.sourceId !== e.sourceRef)!.sourceId;
    expect(sources.some((s) => s.id === other)).toBe(true);
    expect(codes([{ ...e, sourceRef: other }])).toEqual(['timeline_event_mismatch']);
  });

  it('keeps the tool_fact trust check', () => {
    const e = byId('ev-miura-debut');
    const wrongTrust = sources.map((s) =>
      s.id === e.sourceRef ? { ...s, trust: 'model_inference' } : s,
    );
    expect(codes([e])).toEqual([]);
    expect(issues([e], 'x', wrongTrust as typeof sources).map((i) => i.code)).toContain(
      'event_without_tool_source',
    );
  });

  it('rejects an untrusted substituted source with the existing diagnostic only', () => {
    const e = byId('ev-miura-debut');
    const untrusted = { ...sources[0]!, id: 'src_untrusted', trust: 'retrieved_untrusted' };
    const r = issues([{ ...e, sourceRef: untrusted.id }], 'x', [
      ...sources,
      untrusted,
    ] as typeof sources);
    expect(r.map((i) => i.code)).toEqual(['event_without_tool_source']);
  });

  it('still checks id, date, type and label when the source is untrusted', () => {
    const e = byId('ev-miura-debut');
    const untrusted = { ...sources[0]!, id: 'src_untrusted', trust: 'retrieved_untrusted' };
    const r = issues([{ ...e, sourceRef: untrusted.id, date: '1900', label: 'x' }], 'x', [
      ...sources,
      untrusted,
    ] as typeof sources);
    expect(r.map((i) => i.path)).toEqual(['events.0', 'events.0.date', 'events.0.label']);
    expect(codes([e, e])).toEqual(['duplicate_timeline_event']);
  });
});
