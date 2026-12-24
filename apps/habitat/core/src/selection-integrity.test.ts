// SIE-169: repeated place ids are rejected before any calculation, at the tool schema and at the direct function.
import { describe, expect, it } from 'vitest';
import { comparePlaces, simulateBudget, TOOLS } from './domain.js';

describe('comparePlaces duplicate selection', () => {
  it('rejects a duplicate-only selection', () => {
    expect(comparePlaces(['porto', 'porto'])).toEqual({
      error: 'duplicate_place',
      duplicates: ['porto'],
    });
  });
  it('rejects mixed repeated selections, listing each repeat once', () => {
    expect(comparePlaces(['porto', 'valencia-es', 'porto', 'valencia-es', 'porto'])).toEqual({
      error: 'duplicate_place',
      duplicates: ['porto', 'valencia-es'],
    });
  });
  it('keeps the unknown_place error exactly', () => {
    expect(comparePlaces(['porto', 'nowhere'])).toEqual({
      error: 'unknown_place',
      unknown: ['nowhere'],
    });
  });
  it('still compares distinct places', () => {
    const r = comparePlaces(['porto', 'valencia-es']);
    expect(r).not.toHaveProperty('error');
    expect(r).toEqual(comparePlaces(['porto', 'valencia-es']));
  });
  it('rejects duplicates in the tool schema', () => {
    const { input } = TOOLS.compare_places;
    expect(input.safeParse({ ids: ['porto', 'porto'] }).success).toBe(false);
    expect(input.safeParse({ ids: ['porto', 'valencia-es', 'porto'] }).success).toBe(false);
    expect(input.safeParse({ ids: ['porto', 'valencia-es'] }).success).toBe(true);
  });
});

describe('simulateBudget duplicate selection', () => {
  const base = { monthlyIncomeCad: 4000 };
  it('rejects a duplicate-only selection', () => {
    expect(simulateBudget({ ...base, placeIds: ['porto', 'porto'] })).toEqual({
      error: 'duplicate_place',
      duplicates: ['porto'],
    });
  });
  it('rejects mixed repeated selections', () => {
    expect(
      simulateBudget({ ...base, placeIds: ['valencia-es', 'porto', 'valencia-es', 'porto'] }),
    ).toEqual({ error: 'duplicate_place', duplicates: ['valencia-es', 'porto'] });
  });
  it('keeps the unknown_place error exactly', () => {
    expect(simulateBudget({ ...base, placeIds: ['porto', 'nowhere'] })).toEqual({
      error: 'unknown_place',
      unknown: ['nowhere'],
    });
  });
  it('rejects duplicates in the tool schema', () => {
    const { input } = TOOLS.simulate_budget;
    expect(input.safeParse({ ...base, placeIds: ['porto', 'porto'] }).success).toBe(false);
    expect(input.safeParse({ ...base, placeIds: ['porto', 'valencia-es'] }).success).toBe(true);
  });
  it('preserves integer values for rent missing and entered', () => {
    const r = simulateBudget({
      ...base,
      placeIds: ['porto', 'valencia-es'],
      rentEurByPlace: { porto: 900 },
    });
    if ('error' in r) throw new Error('unexpected error');
    const [porto, valencia] = r.scenarios;
    expect(porto?.complete).toBe(true);
    expect(porto?.missing).toEqual([]);
    expect(valencia?.complete).toBe(false);
    expect(valencia?.missing).toEqual(['rent']);
    expect(valencia).not.toHaveProperty('remainingMinor');
    for (const s of r.scenarios) {
      expect(s.incomeMinor).toBe(400000);
      expect(Number.isInteger(s.totalMinor)).toBe(true);
      for (const l of s.lines)
        if ('amountMinor' in l) expect(Number.isInteger(l.amountMinor)).toBe(true);
    }
    expect(porto?.remainingMinor).toBe(400000 - (porto?.totalMinor ?? 0));
  });
});
