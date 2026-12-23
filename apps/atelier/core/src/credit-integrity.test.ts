// Credit integrity at ingestion (SIE-175, F-07): synthetic clones of the recorded fixture, no network, no models.
import { describe, expect, it } from 'vitest';
import { FACTS, FactSetSchema, creditsFor, type FactSet } from './domain.js';

const clone = (): FactSet => structuredClone(FACTS);
const issuePaths = (facts: unknown) => {
  const r = FactSetSchema.safeParse(facts);
  return r.success ? null : r.error.issues.map((i) => i.path.join('.'));
};
const indexOf = (pred: (c: FactSet['credits'][number]) => boolean) => {
  const i = FACTS.credits.findIndex(pred);
  expect(i).toBeGreaterThanOrEqual(0);
  return i;
};

describe('credit integrity', () => {
  it('accepts the recorded fixture clone', () => {
    expect(FactSetSchema.safeParse(clone()).success).toBe(true);
  });

  it('rejects disputed_credit with a non-disputed status', () => {
    const i = indexOf((c) => c.relation === 'disputed_credit');
    for (const status of ['consensus', 'single_source'] as const) {
      const f = clone();
      f.credits[i]!.status = status;
      expect(issuePaths(f), status).toEqual([`credits.${i}.status`]);
    }
  });

  it('rejects documented_credit with disputed status (and its missing note)', () => {
    const i = indexOf((c) => c.relation === 'documented_credit');
    const f = clone();
    f.credits[i]!.status = 'disputed';
    expect(issuePaths(f)).toContain(`credits.${i}.status`);
    f.credits[i]!.note = 'Disputed: some accounts differ.';
    expect(issuePaths(f)).toEqual([`credits.${i}.status`]);
  });

  it('rejects disputed status with an absent, empty or whitespace note', () => {
    const i = indexOf((c) => c.status === 'disputed');
    for (const note of [undefined, '', '  \t\n ']) {
      const f = clone();
      if (note === undefined) delete f.credits[i]!.note;
      else f.credits[i]!.note = note;
      expect(issuePaths(f), JSON.stringify(note)).toEqual([`credits.${i}.note`]);
    }
  });

  it('does not require a note on non-disputed credits, and does not trim other fields', () => {
    const f = clone();
    const i = indexOf((c) => c.status !== 'disputed');
    delete f.credits[i]!.note;
    expect(FactSetSchema.safeParse(f).success).toBe(true);
  });

  it('accepts valid documented, disputed and studio fixture credits', () => {
    for (const relation of ['documented_credit', 'disputed_credit', 'studio_affiliation']) {
      expect(
        FACTS.credits.some((c) => c.relation === relation),
        relation,
      ).toBe(true);
    }
    const f = clone();
    expect(FactSetSchema.parse(f).credits).toEqual(FACTS.credits);
  });

  it('leaves creditsFor results unchanged for every vehicle', () => {
    const ids = FACTS.vehicles.map((v) => v.id);
    const expected = FACTS.credits.filter((c) => ids.includes(c.to)).length;
    const got = creditsFor(ids);
    expect(got.length).toBeGreaterThanOrEqual(expected);
    expect(got.filter((c) => c.status === 'disputed').every((c) => c.note?.trim())).toBe(true);
    expect(creditsFor(ids)).toEqual(got);
  });
});
