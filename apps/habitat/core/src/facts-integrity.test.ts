// SIE-167: fact-set integrity (F06 identical definitions, F11/PC-02 provenance). Offline, over the committed
// synthetic fixture only; each mutation is applied to a structuredClone and must fail for its own reason.
import { describe, expect, it } from 'vitest';
import { FactSetSchema, FACTS, type FactSet } from './domain.js';

const messages = (set: unknown): string[] => {
  const r = FactSetSchema.safeParse(set);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};
const mutated = (fn: (s: FactSet) => void): string[] => {
  const s = structuredClone(FACTS);
  fn(s);
  return messages(s);
};
const expectOnly = (got: string[], re: RegExp) => {
  expect(got.length).toBeGreaterThan(0);
  expect(got.every((m) => re.test(m))).toBe(true);
};

describe('fact-set integrity (SIE-167)', () => {
  it('the original fixture passes', () => {
    expect(messages(structuredClone(FACTS))).toEqual([]);
  });

  it('fixture shares fact keys across places legitimately', () => {
    const counts = new Map<string, number>();
    for (const f of FACTS.facts) counts.set(f.key, (counts.get(f.key) ?? 0) + 1);
    expect([...counts.values()].some((n) => n > 1)).toBe(true);
  });

  it('allows the same key on a newly added place', () => {
    expect(
      mutated((s) => {
        const p = { ...s.places[0]!, id: 'place_extra' };
        s.places.push(p);
        s.facts.push({ ...s.facts[0]!, id: 'fact_extra', placeId: p.id });
      }),
    ).toEqual([]);
  });

  for (const name of ['sources', 'places', 'facts'] as const) {
    it(`rejects blank ${name} id`, () => {
      // Renaming a source/place also orphans its references, so assert the id issue is reported, not that it is alone.
      expect(mutated((s) => void (s[name][0]!.id = '  '))).toContainEqual(
        expect.stringMatching(new RegExp(`^${name}\\.0\\.id: ${name} id must not be blank`)),
      );
    });
    it(`rejects duplicate ${name} id`, () => {
      expect(mutated((s) => void (s[name][1]!.id = s[name][0]!.id))).toContainEqual(
        expect.stringMatching(new RegExp(`^${name}\\.1\\.id: duplicate ${name} id`)),
      );
    });
  }

  const unknownSource: [string, (s: FactSet) => void][] = [
    ['places', (s) => void (s.places[0]!.sourceId = 'src_missing')],
    ['facts', (s) => void (s.facts[0]!.sourceId = 'src_missing')],
    ['climate', (s) => void (s.climate[0]!.sourceId = 'src_missing')],
    ['baskets', (s) => void (s.baskets[0]!.sourceId = 'src_missing')],
    ['fx', (s) => void (s.fx.sourceId = 'src_missing')],
  ];
  for (const [name, fn] of unknownSource)
    it(`rejects unknown sourceId on ${name}`, () => {
      const got = mutated(fn);
      expectOnly(got, /unknown sourceId "src_missing"/);
      expect(got[0]!.startsWith(`${name}.`)).toBe(true);
    });

  const unknownPlace: [string, (s: FactSet) => void][] = [
    ['facts', (s) => void (s.facts[0]!.placeId = 'place_missing')],
    ['climate', (s) => void (s.climate[0]!.placeId = 'place_missing')],
    ['baskets', (s) => void (s.baskets[0]!.placeId = 'place_missing')],
  ];
  for (const [name, fn] of unknownPlace)
    it(`rejects unknown placeId on ${name}`, () => {
      const got = mutated(fn);
      expectOnly(got, /unknown placeId "place_missing"/);
      expect(got[0]!.startsWith(`${name}.`)).toBe(true);
    });

  it('rejects duplicate (placeId, key) fact', () => {
    expectOnly(
      mutated((s) => s.facts.push({ ...s.facts[0]!, id: 'fact_dup', value: 1 })),
      /duplicate fact/,
    );
  });
  it('rejects duplicate (placeId, month) climate', () => {
    expectOnly(
      mutated((s) => s.climate.push({ ...s.climate[0]!, rainMm: 1 })),
      /duplicate climate/,
    );
  });
  it('rejects a second basket for a place', () => {
    expectOnly(
      mutated((s) => s.baskets.push(structuredClone(s.baskets[0]!))),
      /duplicate basket for place/,
    );
  });
  it('rejects duplicate line key within a basket', () => {
    expectOnly(
      mutated((s) => s.baskets[0]!.lines.push({ ...s.baskets[0]!.lines[0]!, amountMinor: 1 })),
      /duplicate basket line key/,
    );
  });
});
