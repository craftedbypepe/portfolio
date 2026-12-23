// F-03/F-12 claim origin integrity (SIE-189): PLACEHOLDER claims may only be pending or withdrawn and never carry
// an approvalRef. Every case clones the committed fixture; the synthetic owner-approved claim is test-only.
import { describe, expect, it } from 'vitest';
import factsJson from '../data/facts.json' with { type: 'json' };
import { FactSetSchema } from './domain.js';

const clone = () => structuredClone(factsJson) as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const messages = (facts: unknown) => {
  const r = FactSetSchema.safeParse(facts);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

const syntheticApproved = {
  id: 'claim_synthetic_test_only',
  topic: 'career',
  text: 'Synthetic test-only claim, not a real career fact.',
  status: 'self-reported',
  origin: 'owner-approved',
  approvalRef: 'test-approval-ref',
  sourceId: 'src_ps_collection',
};

describe('claim origin integrity', () => {
  it('accepts the unchanged fixture', () => {
    expect(messages(clone())).toEqual([]);
  });

  it.each(['verified', 'self-reported'])('rejects a %s PLACEHOLDER claim at status', (status) => {
    const f = clone();
    f.claims[0].status = status;
    expect(messages(f)).toEqual([
      'claims.0.status: PLACEHOLDER claims must be pending or withdrawn',
    ]);
  });

  it.each([
    ['present', 'some-ref'],
    ['empty', ''],
    ['whitespace', '   '],
  ])('rejects a PLACEHOLDER claim with a %s approvalRef', (_label, approvalRef) => {
    const f = clone();
    f.claims[0].approvalRef = approvalRef;
    expect(messages(f)).toEqual([
      'claims.0.approvalRef: PLACEHOLDER claims must not have an approvalRef',
    ]);
  });

  it.each(['pending', 'withdrawn'])('accepts a valid %s PLACEHOLDER claim', (status) => {
    const f = clone();
    f.claims[0].status = status;
    expect(messages(f)).toEqual([]);
  });

  it('accepts a valid synthetic owner-approved non-placeholder claim', () => {
    const f = clone();
    f.claims.push({ ...syntheticApproved });
    expect(messages(f)).toEqual([]);
  });
});
