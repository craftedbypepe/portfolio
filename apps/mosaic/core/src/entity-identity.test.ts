// Stable entity identity (SIE-173): IDs and recorded aliases resolve before name matching. Fixture clones only.
import { describe, expect, it } from 'vitest';
import { FACTS, FactSetSchema, findEntities, type FactSet } from './domain.js';

const clone = (): FactSet => structuredClone(FACTS);
const issuePaths = (facts: unknown) => {
  const r = FactSetSchema.safeParse(facts);
  return r.success ? null : r.error.issues.map((i) => i.path.join('.'));
};
const withAlias = (alias: string) => FACTS.entities.find((e) => e.ids.includes(alias))!;

describe('findEntities identity resolution', () => {
  it('resolves a canonical id, trimmed', () => {
    const e = FACTS.entities[0]!;
    expect(findEntities(e.id)).toEqual([e]);
    expect(findEntities(`  ${e.id}\n`)).toEqual([e]);
  });

  it('resolves an existing recorded alias', () => {
    expect(findEntities('fixture:breuer')).toEqual([withAlias('fixture:breuer')]);
    expect(findEntities(' fixture:breuer ')).toEqual([withAlias('fixture:breuer')]);
  });

  it('does not fuzzy-normalise identifiers', () => {
    expect(findEntities('FIXTURE:BREUER').map((e) => e.ids)).not.toContainEqual(['fixture:breuer']);
  });

  it('keeps name search and Albers ambiguity', () => {
    expect(findEntities('Marcel Breuer').length).toBeGreaterThan(0);
    expect(
      findEntities('Albers')
        .map((e) => e.name)
        .sort(),
    ).toEqual(['Anni Albers', 'Josef Albers']);
  });

  it('retains existing behaviour for unknown tokens', () => {
    expect(findEntities('fixture:nobody')).toEqual([]);
    expect(findEntities('   ')).toEqual([]);
  });
});

describe('FactSetSchema alias integrity', () => {
  it('accepts the unchanged fixture', () => {
    expect(FactSetSchema.safeParse(clone()).success).toBe(true);
  });

  it('allows an alias equal to its own primary id', () => {
    const f = clone();
    f.entities[0]!.ids = [f.entities[0]!.id];
    expect(issuePaths(f)).toBeNull();
  });

  it('rejects primary ids that differ only by whitespace', () => {
    const f = clone();
    const first = f.entities[0]!;
    const second = f.entities[1]!;
    const oldId = second.id;
    second.id = ` ${first.id} `;
    for (const r of f.relations) {
      if (r.from === oldId) r.from = second.id;
      if (r.to === oldId) r.to = second.id;
    }
    const paths = issuePaths(f);
    expect(paths).toContain('entities.1.id');
    expect(paths).not.toContain('entities.0.id');
  });

  it('rejects whitespace-only aliases', () => {
    const f = clone();
    f.entities[0]!.ids = ['  '];
    expect(issuePaths(f)).toContain('entities.0.ids.0');
  });

  it('rejects duplicate aliases within an entity', () => {
    const f = clone();
    f.entities[0]!.ids = ['x:a', ' x:a'];
    expect(issuePaths(f)).toContain('entities.0.ids.1');
  });

  it('rejects an alias repeated across entities', () => {
    const f = clone();
    f.entities[0]!.ids = ['x:shared'];
    f.entities[1]!.ids = ['x:shared'];
    expect(issuePaths(f)).toContain('entities.1.ids.0');
  });

  it("rejects an alias colliding with another entity's primary id", () => {
    const f = clone();
    f.entities[0]!.ids = [f.entities[1]!.id];
    expect(issuePaths(f)).toContain('entities.0.ids.0');
  });
});
