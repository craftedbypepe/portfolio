// F-04 input validation: compare_proportions takes 2-4 distinct known variant ids; anything else throws before a
// result is built. Fixture-only, offline.
import { describe, expect, it } from 'vitest';
import { compareProportions, FACTS, TOOLS } from './domain.js';

const ALL = FACTS.vehicles.map((v) => v.id);
const direct = (ids: string[]) => () => compareProportions(ids);
const viaTool = (ids: string[]) => () => TOOLS.compare_proportions.run({ ids });

describe('compare_proportions input validation', () => {
  it.each([
    ['direct', direct],
    ['tool', viaTool],
  ])('%s: rejects an unknown id in a mixed list', (_n, call) => {
    expect(call(['miura-p400', 'no-such-variant'])).toThrow(/unknown variant ids: no-such-variant/);
  });

  it.each([
    ['direct', direct],
    ['tool', viaTool],
  ])('%s: rejects duplicate ids', (_n, call) => {
    expect(call(['miura-p400', 'miura-p400'])).toThrow(/duplicate variant ids: miura-p400/);
    expect(call(['miura-p400', 'countach-lp400', 'miura-p400'])).toThrow(/duplicate/);
  });

  it.each([
    ['direct', direct],
    ['tool', viaTool],
  ])('%s: rejects 0, 1 and 5 ids', (_n, call) => {
    expect(call([])).toThrow(/requires 2-4 variant ids, received 0/);
    expect(call(['miura-p400'])).toThrow(/received 1/);
    expect(call([...ALL, 'miura-p400'])).toThrow(/received 5/);
  });

  it('accepts distinct known variants, preserving request order, gaps and ratios', () => {
    const r = compareProportions(['countach-lp500s', 'miura-p400', 'countach-lp400']);
    expect(r.subjects.map((s) => s.id)).toEqual([
      'countach-lp500s',
      'miura-p400',
      'countach-lp400',
    ]);
    expect(TOOLS.compare_proportions.run({ ids: ['countach-lp500s', 'miura-p400'] })).toEqual(
      compareProportions(['countach-lp500s', 'miura-p400']),
    );

    const gaps = r.measures.filter((m) => m.confidence === 'gap');
    expect(gaps.length).toBeGreaterThan(0);
    for (const g of gaps) expect(g).not.toHaveProperty('value');

    for (const v of ['miura-p400', 'countach-lp400']) {
      const len = r.measures.find((m) => m.vehicleId === v && m.metric === 'length');
      const wb = r.measures.find((m) => m.vehicleId === v && m.metric === 'wheelbase');
      const ratio = r.measures.find((m) => m.vehicleId === v && m.metric === 'wheelbase_to_length');
      expect(ratio?.value).toBe(Math.round((wb!.value! / len!.value!) * 1000) / 1000);
    }
    // a variant without both length and wheelbase has no ratio row
    expect(
      r.measures.some(
        (m) => m.vehicleId === 'countach-lp500s' && m.metric === 'wheelbase_to_length',
      ),
    ).toBe(false);
  });

  it('accepts four distinct variants', () => {
    expect(compareProportions(ALL).subjects).toHaveLength(4);
  });
});

describe('TOOLS.compare_proportions.input schema', () => {
  const parse = (ids: string[]) => TOOLS.compare_proportions.input.safeParse({ ids });

  it('rejects duplicate ids', () => {
    const r = parse(['miura-p400', 'miura-p400']);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain('Duplicate variant id "miura-p400"');
  });

  it('rejects unknown ids', () => {
    const r = parse(['miura-p400', 'no-such-variant']);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain('Unknown variant id "no-such-variant"');
  });

  it('rejects too few and too many ids', () => {
    expect(parse(['miura-p400']).success).toBe(false);
    expect(parse([...ALL, 'miura-p400']).success).toBe(false);
  });

  it('accepts distinct known ids and the parsed ids run unchanged', () => {
    const ids = ['countach-lp500s', 'miura-p400'];
    const r = parse(ids);
    expect(r.success).toBe(true);
    expect(r.data?.ids).toEqual(ids);
    expect(TOOLS.compare_proportions.run(r.data!)).toEqual(compareProportions(ids));
  });
});
