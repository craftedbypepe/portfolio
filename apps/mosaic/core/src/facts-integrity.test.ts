// Fact-set provenance and ID integrity (SIE-165): synthetic clones of the recorded fixture, no network, no models.
import { describe, expect, it } from 'vitest';
import { FACTS, FactSetSchema, type FactSet } from './domain.js';

const clone = (): FactSet => structuredClone(FACTS);
const issuePaths = (facts: unknown) => {
  const r = FactSetSchema.safeParse(facts);
  return r.success ? null : r.error.issues.map((i) => i.path.join('.'));
};

describe('FactSetSchema integrity', () => {
  it('accepts the recorded fixture unchanged', () => {
    expect(FactSetSchema.safeParse(clone()).success).toBe(true);
  });

  it('rejects blank ids in every collection', () => {
    for (const key of ['sources', 'entities', 'works', 'relations'] as const) {
      const f = clone();
      f[key][0]!.id = '   ';
      expect(issuePaths(f), key).toContain(`${key}.0.id`);
    }
  });

  it('rejects duplicate ids in every collection, at the later item', () => {
    for (const key of ['sources', 'entities', 'works', 'relations'] as const) {
      const f = clone();
      (f[key] as { id: string }[])[1]!.id = f[key][0]!.id;
      expect(issuePaths(f), key).toContain(`${key}.1.id`);
    }
  });

  it('rejects unknown or absent source references', () => {
    for (const key of ['entities', 'works', 'relations'] as const) {
      const unknown = clone();
      unknown[key][0]!.sourceId = 'src_missing';
      expect(issuePaths(unknown), key).toContain(`${key}.0.sourceId`);

      const absent = clone();
      absent.sources = [];
      expect(issuePaths(absent), key).toContain(`${key}.0.sourceId`);
    }
  });

  it('rejects unresolved relation endpoints', () => {
    const f = clone();
    f.relations[0]!.from = 'nobody';
    f.relations[0]!.to = 'nowhere';
    expect(issuePaths(f)).toEqual(expect.arrayContaining(['relations.0.from', 'relations.0.to']));
  });

  it('does not require work maker/group ids to match entity records', () => {
    const f = clone();
    f.works[0]!.makerId = 'unrecorded-maker';
    f.works[0]!.groupId = 'unrecorded-group';
    expect(FactSetSchema.safeParse(f).success).toBe(true);
  });
});
