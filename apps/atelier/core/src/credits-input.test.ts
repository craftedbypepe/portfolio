// F-07 input validation: credits_for takes 1-4 distinct, exact, known vehicle ids; anything else throws before any
// filtering, so an unknown id is never confused with a known vehicle that has no credits. Fixture-only, offline.
import { describe, expect, it } from 'vitest';
import { creditsFor, TOOLS } from './domain.js';

const direct = (ids: string[]) => () => creditsFor(ids);
const viaTool = (ids: string[]) => () => TOOLS.credits_for.run({ ids });
const both = [
  ['direct', direct],
  ['tool', viaTool],
] as const;

describe('credits_for input validation', () => {
  it.each(both)('%s: rejects unknown-only ids', (_n, call) => {
    expect(call(['no-such-variant'])).toThrow(/unknown vehicle ids: no-such-variant/);
  });

  it.each(both)('%s: rejects an unknown id in a mixed list', (_n, call) => {
    expect(call(['miura-p400', 'no-such-variant'])).toThrow(/unknown vehicle ids: no-such-variant/);
  });

  it.each(both)('%s: rejects known person and studio ids', (_n, call) => {
    expect(call(['gandini'])).toThrow(/unknown vehicle ids: gandini/);
    expect(call(['bertone'])).toThrow(/unknown vehicle ids: bertone/);
    expect(call(['miura-p400', 'giugiaro'])).toThrow(/unknown vehicle ids: giugiaro/);
  });

  it.each(both)('%s: rejects duplicate ids', (_n, call) => {
    expect(call(['miura-p400', 'miura-p400'])).toThrow(/duplicate vehicle ids: miura-p400/);
  });

  it.each(both)('%s: rejects 0 and 5 ids', (_n, call) => {
    expect(call([])).toThrow(/requires 1-4 vehicle ids, received 0/);
    expect(
      call(['miura-p400', 'countach-lp400', 'countach-lp500s', 'countach-25th', 'miura-p400']),
    ).toThrow(/received 5/);
  });

  it.each(both)('%s: rejects blank, padded, wrong-case and noncanonical ids', (_n, call) => {
    for (const id of [
      '',
      ' ',
      ' miura-p400',
      'miura-p400 ',
      'Miura-P400',
      'MIURA-P400',
      'miura_p400',
    ])
      expect(call([id])).toThrow(/unknown vehicle ids/);
  });

  it('tool schema enforces the same contract', () => {
    const parse = (ids: unknown) => TOOLS.credits_for.input.safeParse({ ids }).success;
    expect(parse(['miura-p400'])).toBe(true);
    expect(parse(['miura-p400', 'countach-lp400'])).toBe(true);
    expect(parse([])).toBe(false);
    expect(parse(['miura-p400', 'countach-lp400', 'countach-lp500s', 'countach-25th', 'x'])).toBe(
      false,
    );
    expect(parse(['miura-p400', 'miura-p400'])).toBe(false);
    expect(parse(['no-such-variant'])).toBe(false);
    expect(parse(['gandini'])).toBe(false);
    expect(parse([' miura-p400'])).toBe(false);
    expect(parse(['Miura-P400'])).toBe(false);
    expect(parse([''])).toBe(false);
    expect(TOOLS.credits_for.input.safeParse({ ids: ['miura-p400'], extra: 1 }).success).toBe(
      false,
    );
  });

  it('returns credits for one vehicle, preserving disputed status and notes', () => {
    const r = creditsFor(['miura-p400']);
    expect(r.map((c) => c.id)).toEqual([
      'cr-miura-gandini',
      'cr-miura-giugiaro',
      'cr-miura-nuccio',
      'aff-gandini-bertone',
    ]);
    const disputed = r.filter((c) => c.relation === 'disputed_credit');
    expect(disputed).toHaveLength(3);
    for (const c of disputed) {
      expect(c.status).toBe('disputed');
      expect(c.note?.trim().length).toBeGreaterThan(0);
    }
    expect(r.find((c) => c.id === 'aff-gandini-bertone')).toMatchObject({
      from: 'Marcello Gandini',
      to: 'Carrozzeria Bertone',
      relation: 'studio_affiliation',
    });
    expect(TOOLS.credits_for.run({ ids: ['miura-p400'] })).toEqual(r);
  });

  it('returns credits for two vehicles in fixture order', () => {
    const r = creditsFor(['countach-lp400', 'miura-p400']);
    expect(r.map((c) => c.id)).toEqual([
      'cr-miura-gandini',
      'cr-miura-giugiaro',
      'cr-miura-nuccio',
      'cr-countach-gandini',
      'aff-gandini-bertone',
    ]);
    expect(creditsFor(['miura-p400', 'countach-lp400'])).toEqual(r);
  });

  it.each(both)('%s: a known vehicle with no credits returns []', (_n, call) => {
    expect(call(['countach-lp500s'])()).toEqual([]);
    expect(call(['countach-25th'])()).toEqual([]);
  });
});
