// SIE-178 (F-06/PC-04, F-09): an unresolved entity ID must not look like a sourced absence of a documented link.
import { describe, expect, it } from 'vitest';
import { documentedLinks, FACTS, TOOLS } from './domain.js';

describe('documentedLinks input boundary', () => {
  it('returns the documented link for a known pair', () => {
    const links = documentedLinks('breuer', 'bauhaus');
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((r) => r.kind === 'documented')).toBe(true);
  });

  it('returns the same links in the reversed direction', () => {
    expect(documentedLinks('bauhaus', 'breuer')).toEqual(documentedLinks('breuer', 'bauhaus'));
  });

  it('returns [] for a thematic-only known pair', () => {
    expect(FACTS.relations.some((r) => r.from === 'bauhaus' && r.to === 'japanese-furniture')).toBe(
      true,
    );
    expect(documentedLinks('bauhaus', 'japanese-furniture')).toEqual([]);
  });

  it('returns [] for a confirmed no-link known pair', () => {
    expect(documentedLinks('itten', 'perriand')).toEqual([]);
  });

  it('throws a descriptive error for one or both unknown IDs', () => {
    expect(() => documentedLinks('breuer', 'nobody')).toThrow(
      /unknown canonical entity ID "nobody"/,
    );
    expect(() => documentedLinks('nobody', 'breuer')).toThrow(/"nobody"/);
    expect(() => documentedLinks('ghost', 'nobody')).toThrow(/"ghost", "nobody"/);
  });

  it.each([' breuer', 'breuer ', 'Breuer', 'BREUER', '', '   ', 'Marcel Breuer', '\tbreuer\n'])(
    'rejects blank, whitespace or noncanonical token %j',
    (token) => {
      expect(() => documentedLinks(token, 'bauhaus')).toThrow(/unknown canonical entity ID/);
      expect(() => documentedLinks('bauhaus', token)).toThrow(/unknown canonical entity ID/);
    },
  );
});

describe('TOOLS.documented_links schema', () => {
  const { input } = TOOLS.documented_links;

  it('accepts known canonical IDs', () => {
    expect(input.safeParse({ a: 'breuer', b: 'bauhaus' }).success).toBe(true);
  });

  it.each([
    [{ a: 'breuer', b: 'nobody' }],
    [{ a: 'nobody', b: 'breuer' }],
    [{ a: 'x', b: 'y' }],
    [{ a: ' breuer', b: 'bauhaus' }],
    [{ a: 'breuer', b: '' }],
    [{ a: 'Breuer', b: 'bauhaus' }],
    [{ a: 'breuer' }],
    [{ a: 'breuer', b: 'bauhaus', extra: 1 }],
  ])('rejects invalid input %j', (value) => {
    expect(input.safeParse(value).success).toBe(false);
  });
});
