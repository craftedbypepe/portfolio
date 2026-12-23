// SIE-172: Atria fact-set integrity (F-02/F-07/F-23). Offline, over the committed synthetic fixture only; each
// mutation is applied to a structuredClone and must fail for its own reason.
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

describe('fact-set integrity (SIE-172)', () => {
  it('the original fixture passes', () => {
    expect(messages(structuredClone(FACTS))).toEqual([]);
  });

  it('the fixture already contains a legitimate same-area walk leg', () => {
    expect(FACTS.legs.some((l) => l.a === l.b && l.mode === 'walk')).toBe(true);
  });

  it('allows a new same-area walk leg', () => {
    expect(
      mutated((s) => {
        s.legs.push({
          ...s.legs[0]!,
          id: 'leg-pd-pd',
          a: 'paddington',
          b: 'paddington',
          mode: 'walk',
        });
      }),
    ).toEqual([]);
  });

  for (const name of ['sources', 'places', 'museums', 'legs'] as const) {
    it(`rejects blank ${name} id`, () => {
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

  it('rejects a museum id that collides with a place id', () => {
    expect(mutated((s) => void (s.museums[0]!.id = s.places[0]!.id))).toContainEqual(
      expect.stringMatching(/^museums\.0\.id: museum id ".*" collides with a place id/),
    );
  });

  const dangling: [string, string, (s: FactSet) => void][] = [
    ['places', 'places.0.sourceId', (s) => void (s.places[0]!.sourceId = 'src_missing')],
    ['museums', 'museums.0.sourceId', (s) => void (s.museums[0]!.sourceId = 'src_missing')],
    [
      'museum hours',
      'museums.0.hours.sourceId',
      (s) => void (s.museums[0]!.hours.sourceId = 'src_missing'),
    ],
    ['legs', 'legs.0.sourceId', (s) => void (s.legs[0]!.sourceId = 'src_missing')],
    ['fares', 'fares.sourceId', (s) => void (s.fares.sourceId = 'src_missing')],
  ];
  for (const [name, path, fn] of dangling) {
    it(`rejects dangling ${name} sourceId`, () => {
      expect(mutated(fn)).toEqual([`${path}: unknown sourceId "src_missing"`]);
    });
  }

  it('rejects a leg endpoint that is not a fixture area', () => {
    expect(mutated((s) => void (s.legs[0]!.a = 'nowhere'))).toEqual([
      'legs.0.a: leg endpoint "nowhere" is not a fixture area',
    ]);
    expect(mutated((s) => void (s.legs[0]!.b = 'nowhere'))).toEqual([
      'legs.0.b: leg endpoint "nowhere" is not a fixture area',
    ]);
  });

  it('rejects a duplicate area-pair leg', () => {
    expect(mutated((s) => void s.legs.push({ ...s.legs[0]!, id: 'leg-dup' }))).toEqual([
      expect.stringMatching(/^legs\.\d+: duplicate travel leg/),
    ]);
  });

  it('rejects a reversed duplicate area-pair leg', () => {
    expect(
      mutated((s) => {
        const l = s.legs[0]!;
        s.legs.push({ ...l, id: 'leg-rev', a: l.b, b: l.a });
      }),
    ).toEqual([expect.stringMatching(/^legs\.\d+: duplicate travel leg/)]);
  });
});
