// SIE-195 (F-03/F-08/F-12): CareerTimeline entry IDs and claim IDs are each unique within a timeline. Recorded
// fixture facts only; no model, no network. Placeholder claims are used for the offline harness, not as owner evidence.
import { type UINode, type UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import { FACTS, portfolioSiteRuntime, toSource } from './domain.js';

const runtime = portfolioSiteRuntime();
const [claimA, claimB] = FACTS.claims;

const entry = (id: string, claimId: string, over: Record<string, unknown> = {}) => ({
  id,
  claimId,
  label: 'Placeholder entry',
  status: 'pending',
  sourceRef: 'src_ps_career',
  ...over,
});
const timeline = (entries: unknown[]): UISpec => {
  const nodes: UINode[] = [
    { id: 't', type: 'CareerTimeline', props: { title: 'Career', entries } },
  ];
  return {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label: 'career', confidence: 'high' },
    root: 't',
    nodes,
    sources: [...new Set(JSON.stringify(nodes).match(/src_[a-z0-9_]+/g) ?? [])].map(toSource),
    actions: [],
  };
};
const issues = (entries: unknown[]) => {
  const r = runtime.validate(timeline(entries));
  return r.ok ? [] : r.issues.map((i) => `${i.code}@${i.path}`);
};

describe('CareerTimeline identity (SIE-195)', () => {
  it('fixture has two distinct placeholder claims', () => {
    expect(claimA && claimB && claimA.id !== claimB.id).toBe(true);
  });

  it('accepts distinct entry IDs and distinct claim IDs', () => {
    expect(issues([entry('e1', claimA!.id), entry('e2', claimB!.id)])).toEqual([]);
    expect(issues([entry('e1', claimA!.id)])).toEqual([]);
  });

  it('flags the same claim under different entry IDs on the repeat', () => {
    const r = issues([entry('e1', claimA!.id), entry('e2', claimA!.id)]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatch(/^duplicate_claim_id@.*entries\.1\.claimId$/);
  });

  it('flags a reused entry ID for distinct claims on the repeat', () => {
    const r = issues([entry('e1', claimA!.id), entry('e1', claimB!.id)]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatch(/^duplicate_entry_id@.*entries\.1\.id$/);
  });

  it('flags both when entry ID and claim ID repeat, deterministically', () => {
    const entries = [entry('e1', claimA!.id), entry('e1', claimA!.id), entry('e1', claimA!.id)];
    const r = issues(entries);
    expect(r).toHaveLength(4);
    expect(r.map((x) => x.replace(/^.*@.*?entries\./, ''))).toEqual([
      '1.id',
      '1.claimId',
      '2.id',
      '2.claimId',
    ]);
    expect(issues(entries)).toEqual(r);
  });

  it('keeps existing negatives unchanged', () => {
    expect(issues([entry('e1', claimA!.id, { label: 'Role A' })])[0]).toMatch(
      /^placeholder_unlabelled@/,
    );
    expect(issues([entry('e1', claimA!.id, { status: 'verified' })])[0]).toMatch(
      /^claim_status_mismatch@/,
    );
    expect(issues([entry('e1', 'claim_design_lead')])[0]).toMatch(/^unknown_claim@/);
    expect(issues([entry('e1', claimA!.id, { sourceRef: 'src_ps_collection' })])[0]).toMatch(
      /^claim_source_mismatch@/,
    );
  });
});
