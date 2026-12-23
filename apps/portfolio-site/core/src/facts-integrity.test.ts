// F-03/F-12 fixture claim provenance (SIE-170): the fact-set schema rejects duplicate or blank ids, dangling
// sourceIds and blank approvals. Every case clones the committed fixture; the synthetic owner-approved claim is
// test-only and carries no real career data.
import { describe, expect, it } from 'vitest';
import factsJson from '../data/facts.json' with { type: 'json' };
import { careerEvidence, FACTS, FactSetSchema } from './domain.js';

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

describe('fact-set provenance integrity', () => {
  it('accepts the unchanged fixture, including archived projects', () => {
    expect(messages(clone())).toEqual([]);
    expect(FACTS.projects.length).toBeGreaterThan(0);
  });

  it('keeps careerEvidence reporting no approved evidence for the fixture', () => {
    expect(careerEvidence().approved).toEqual([]);
    expect(careerEvidence().note).toMatch(/No owner-approved career evidence/);
  });

  it('rejects a blank source id', () => {
    const f = clone();
    f.sources[0].id = '  ';
    expect(messages(f)).toContain('sources.0.id: source id must not be blank');
  });

  it('rejects a duplicate source id', () => {
    const f = clone();
    f.sources.push({ ...f.sources[0] });
    expect(messages(f)).toContain(
      `sources.${f.sources.length - 1}.id: duplicate source id "${f.sources[0].id}"`,
    );
  });

  it('rejects a duplicate project slug', () => {
    const f = clone();
    f.projects.push({ ...f.projects[0] });
    expect(messages(f)).toContain(
      `projects.${f.projects.length - 1}.slug: duplicate project slug "${f.projects[0].slug}"`,
    );
  });

  it('rejects a blank claim id', () => {
    const f = clone();
    f.claims[0].id = '';
    expect(messages(f)).toContain('claims.0.id: claim id must not be blank');
  });

  it('rejects a duplicate claim id', () => {
    const f = clone();
    f.claims.push({ ...f.claims[0] });
    expect(messages(f)).toContain(
      `claims.${f.claims.length - 1}.id: duplicate claim id "${f.claims[0].id}"`,
    );
  });

  it('rejects a dangling collection sourceId', () => {
    const f = clone();
    f.collection.sourceId = 'src_missing';
    expect(messages(f)).toContain('collection.sourceId: unknown sourceId "src_missing"');
  });

  it('rejects a dangling project sourceId', () => {
    const f = clone();
    f.projects[0].sourceId = 'src_missing';
    expect(messages(f)).toContain('projects.0.sourceId: unknown sourceId "src_missing"');
  });

  it('rejects a dangling claim sourceId', () => {
    const f = clone();
    f.claims[0].sourceId = 'src_missing';
    expect(messages(f)).toContain('claims.0.sourceId: unknown sourceId "src_missing"');
  });

  it.each([
    ['whitespace', '   '],
    ['empty', ''],
    ['missing', undefined],
  ])('rejects an owner-approved claim with a %s approvalRef', (_label, approvalRef) => {
    const f = clone();
    f.claims.push({ ...syntheticApproved, approvalRef });
    expect(messages(f).join('\n')).toMatch(/approvalRef/);
  });

  it('accepts a valid explicit synthetic owner-approved claim', () => {
    const f = clone();
    f.claims.push({ ...syntheticApproved });
    expect(messages(f)).toEqual([]);
  });
});
