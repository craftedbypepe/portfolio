// SIE-201 (F-03/F-12): VehicleProfile identity (vehicleId, name, years) and source must match the recorded variant.
// Recorded fixture only: goldens come from getVehicle, no live calls. summary/creditLine/creditNote stay free-form.
import { describe, expect, it } from 'vitest';
import { atelierRuntime, FACTS, getVehicle, toSource } from './domain.js';

const runtime = atelierRuntime();
const IDS = FACTS.vehicles.map((v) => v.id);

type Props = Record<string, unknown> & {
  vehicleId: string;
  name: string;
  years: string;
  sourceRef: string;
};
const golden = (id: string): Props => {
  const v = getVehicle(id)!;
  return {
    vehicleId: v.id,
    name: v.name,
    years: v.years,
    summary: v.summary,
    sourceRef: v.sourceId,
  };
};
const sourcesFor = (...ids: string[]) => [...new Set(ids)].map(toSource);

const issues = (
  props: Props,
  srcs: ReturnType<typeof sourcesFor> = sourcesFor(props.sourceRef),
) => {
  const r = runtime.validate({
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'understand', confidence: 'high' },
    root: 'main',
    nodes: [{ id: 'main', type: 'VehicleProfile', props }],
    sources: srcs,
    actions: [],
  });
  return r.ok ? [] : r.issues.map((i) => ({ code: i.code, path: i.path.replace(/^main\./, '') }));
};
const codes = (props: Props, srcs?: ReturnType<typeof sourcesFor>) =>
  issues(props, srcs).map((i) => i.code);

describe('VehicleProfile provenance (SIE-201)', () => {
  it('covers the four recorded variants', () => {
    expect(IDS.length).toBe(4);
    expect(IDS).toContain('miura-p400');
  });

  it.each(IDS)('accepts the getVehicle output for %s', (id) => {
    expect(issues(golden(id))).toEqual([]);
  });

  it('accepts a free-form summary, credit line and consistent credit', () => {
    const g = {
      ...golden(IDS[0]!),
      summary: 'Anything at all.',
      creditLine: 'Someone',
      creditStatus: 'consensus',
    };
    expect(issues(g)).toEqual([]);
  });

  it('rejects an unknown or non-variant vehicleId', () => {
    for (const vehicleId of ['invented-variant', 'miura', 'countach']) {
      expect(issues({ ...golden(IDS[0]!), vehicleId })).toEqual([
        { code: 'unknown_vehicle', path: 'vehicleId' },
      ]);
    }
  });

  it("rejects another variant's name and years", () => {
    const [a, b] = [golden(IDS[0]!), golden(IDS[1]!)];
    expect(b.name).not.toBe(a.name);
    expect(issues({ ...a, name: b.name })).toEqual([
      { code: 'vehicle_profile_mismatch', path: 'name' },
    ]);
    const other = IDS.map(golden).find((g) => g.years !== a.years)!;
    expect(issues({ ...a, years: other.years })).toEqual([
      { code: 'vehicle_profile_mismatch', path: 'years' },
    ]);
    expect(issues({ ...a, name: 'Miura', years: '1900' }).map((i) => i.path)).toEqual([
      'name',
      'years',
    ]);
  });

  it('rejects a swapped genuine source', () => {
    const a = golden(IDS[0]!);
    const other = FACTS.vehicles.find((v) => v.sourceId !== a.sourceRef)!.sourceId;
    expect(issues({ ...a, sourceRef: other })).toEqual([
      { code: 'vehicle_profile_mismatch', path: 'sourceRef' },
    ]);
  });

  it('rejects an available non-tool_fact source with one diagnostic', () => {
    const a = golden(IDS[0]!);
    const wrongTrust = [{ ...toSource(a.sourceRef), trust: 'model_inference' as const }];
    expect(codes(a, wrongTrust)).toEqual(['vehicle_without_tool_source']);
    const substituted = {
      ...toSource(a.sourceRef),
      id: 'src_untrusted',
      trust: 'retrieved_untrusted' as const,
    };
    expect(codes({ ...a, sourceRef: 'src_untrusted' }, [substituted])).toEqual([
      'vehicle_without_tool_source',
    ]);
  });

  it('leaves missing and unavailable sources to the generic gate', () => {
    const a = golden(IDS[0]!);
    expect(codes(a, [])).toEqual(['unresolved_source']);
    const unavailable = [{ ...toSource(a.sourceRef), availability: 'gap' as const }];
    expect(codes(a, unavailable)).toEqual(['source_unavailable']);
    // A non-recorded ref that the generic gate already rejects gets no extra sourceRef diagnostic.
    expect(codes({ ...a, sourceRef: 'src_not_recorded' }, [])).toEqual(['unresolved_source']);
    expect(codes({ ...a, sourceRef: 'src_gap' }, [{ ...unavailable[0]!, id: 'src_gap' }])).toEqual([
      'source_unavailable',
    ]);
  });

  it('keeps the existing credit diagnostics', () => {
    const a = golden(IDS[0]!);
    expect(codes({ ...a, creditLine: 'Someone' })).toEqual(['credit_without_status']);
    expect(codes({ ...a, creditLine: 'Someone', creditStatus: 'disputed' })).toEqual([
      'disputed_credit_without_note',
    ]);
    expect(
      issues({ ...a, creditLine: 'Someone', creditStatus: 'disputed', creditNote: 'Contested.' }),
    ).toEqual([]);
  });
});
