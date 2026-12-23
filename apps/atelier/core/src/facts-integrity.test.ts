// Fact-set integrity (SIE-168, F-04/F-12): synthetic clones of the recorded fixture, no network, no models.
import { describe, expect, it } from 'vitest';
import { FACTS, FactSetSchema, type FactSet } from './domain.js';

const clone = (): FactSet => structuredClone(FACTS);
const issuePaths = (facts: unknown) => {
  const r = FactSetSchema.safeParse(facts);
  return r.success ? null : r.error.issues.map((i) => i.path.join('.'));
};
const COLLECTIONS = [
  'sources',
  'lines',
  'vehicles',
  'events',
  'people',
  'credits',
  'measurements',
] as const;
const SOURCED = COLLECTIONS.filter((k) => k !== 'sources');

describe('FactSetSchema integrity', () => {
  it('accepts the recorded fixture unchanged', () => {
    expect(FactSetSchema.safeParse(clone()).success).toBe(true);
  });

  it('rejects blank ids in every collection', () => {
    for (const key of COLLECTIONS) {
      const f = clone();
      f[key][0]!.id = '   ';
      expect(issuePaths(f), key).toContain(`${key}.0.id`);
    }
  });

  it('rejects duplicate ids in every collection, at the appended copy', () => {
    for (const key of COLLECTIONS) {
      const f = clone();
      (f[key] as { id: string }[]).push({ ...f[key][0]! });
      expect(issuePaths(f), key).toContain(`${key}.${f[key].length - 1}.id`);
    }
  });

  it('rejects dangling source ids on every sourced record', () => {
    for (const key of SOURCED) {
      const f = clone();
      f[key][0]!.sourceId = 'src_missing';
      expect(issuePaths(f), key).toContain(`${key}.0.sourceId`);
    }
  });

  it('rejects a vehicle with an unknown line', () => {
    const f = clone();
    f.vehicles[0]!.lineId = 'no-such-line';
    expect(issuePaths(f)).toContain('vehicles.0.lineId');
  });

  it('rejects an event with an unknown line or vehicle', () => {
    const a = clone();
    a.events[0]!.lineId = 'no-such-line';
    expect(issuePaths(a)).toContain('events.0.lineId');
    const b = clone();
    b.events[0]!.vehicleId = 'no-such-vehicle';
    expect(issuePaths(b)).toContain('events.0.vehicleId');
  });

  it('rejects an event whose vehicle belongs to a different line', () => {
    const f = clone();
    f.lines.push({ ...f.lines[0]!, id: 'other-line' }); // the fixture has one line: add a second
    f.events[0]!.lineId = 'other-line';
    expect(issuePaths(f)).toContain('events.0.vehicleId');
  });

  it('rejects unresolved credit endpoints, accepting people or vehicles', () => {
    for (const end of ['from', 'to'] as const) {
      const f = clone();
      f.credits[0]![end] = 'nobody';
      expect(issuePaths(f), end).toContain(`credits.0.${end}`);
    }
    const ok = clone();
    ok.credits[0]!.from = ok.vehicles[0]!.id;
    ok.credits[0]!.to = ok.people[0]!.id;
    expect(FactSetSchema.safeParse(ok).success).toBe(true);
  });

  it('rejects a measurement for an unknown vehicle', () => {
    const f = clone();
    f.measurements[0]!.vehicleId = 'no-such-vehicle';
    expect(issuePaths(f)).toContain('measurements.0.vehicleId');
  });

  it('rejects a duplicate vehicle+metric, but allows a shared metric across variants and a shared source', () => {
    const dup = clone();
    dup.measurements.push({ ...dup.measurements[0]!, id: 'm-dup' });
    expect(issuePaths(dup)).toContain(`measurements.${dup.measurements.length - 1}.metric`);

    const ok = clone();
    const m = ok.measurements[0]!;
    const other = ok.vehicles.find((v) => v.id !== m.vehicleId)!;
    const taken = ok.measurements.some((x) => x.vehicleId === other.id && x.metric === m.metric);
    if (!taken)
      ok.measurements.push({ ...m, id: 'm-shared', vehicleId: other.id, sourceId: m.sourceId });
    expect(FactSetSchema.safeParse(ok).success).toBe(true);
  });
});
