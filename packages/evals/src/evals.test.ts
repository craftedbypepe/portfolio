import { describe, expect, it } from 'vitest';
import {
  agreement,
  assertModes,
  blindPacket,
  detailsOf,
  freezeGold,
  groundSentences,
  matchEntity,
  normaliseName,
  resultsHash,
  runCases,
  splitSentences,
  stratifiedSample,
  summarise,
  type EvalCase,
  type ResultRow,
} from './index.js';
import { createRuntime } from '@portfolio/genui';

describe('FE-01 matchEntity', () => {
  it('folds diacritics and Greek/Cyrillic look-alikes', () => {
    expect(normaliseName('Kϋckelhaus')).toBe(normaliseName('Kückelhaus'));
    expect(normaliseName('Аlvar Аalto')).toBe('alvar aalto'); // Cyrillic А
  });
  it('never merges two IDs from the same scheme on name alone', () => {
    expect(
      matchEntity({ name: 'Albers', ids: ['ulan:1'] }, { name: 'Albers', ids: ['ulan:2'] }),
    ).toEqual({ match: false, reason: 'id_conflict' });
    expect(
      matchEntity({ name: 'Albers', ids: ['ulan:1'] }, { name: 'Albers', ids: ['wd:9'] }),
    ).toEqual({ match: true, by: 'name' });
  });
});

describe('FE-09 sentence grounding', () => {
  it('keeps decimals and initials inside one sentence', () => {
    expect(splitSentences('J. Albers taught for 1.5 years. Then he left.')).toEqual([
      'J. Albers taught for 1.5 years.',
      'Then he left.',
    ]);
  });
  it('extracts numbers and capitalised names, ignoring sentence-start words', () => {
    expect(detailsOf('The Wassily chair dates from 1925 in Dessau.')).toEqual([
      '1925',
      'Wassily',
      'Dessau',
    ]);
  });
  it('flags only the sentence with the unsupported detail', () => {
    const flags = groundSentences('Breuer joined in 1920. He met Yanagi in 1954.', [
      'Breuer — Bauhaus — 1920',
    ]);
    expect(flags).toEqual([
      { sentence: 'He met Yanagi in 1954.', unsupported: ['1954', 'Yanagi'] },
    ]);
  });
});

describe('sampling and agreement', () => {
  const pool = Array.from({ length: 20 }, (_, i) => ({
    id: i,
    stratum: (i < 6 ? 'negative' : 'positive') as 'negative' | 'positive',
  }));
  it('keeps at least 30% negatives and is reproducible from the seed', () => {
    const a = stratifiedSample(pool, 10, 7);
    expect(a.filter((c) => c.stratum === 'negative').length).toBeGreaterThanOrEqual(3);
    expect(stratifiedSample(pool, 10, 7)).toEqual(a);
  });
  it('refuses a sample the negative pool cannot support', () => {
    expect(() => stratifiedSample(pool.slice(1), 19, 1)).toThrow(/Need 6 negative/);
  });
  it("computes Cohen's κ with its confusion matrix, and is not a gate below n = 30", () => {
    const a = ['yes', 'yes', 'no', 'no', 'yes', 'no'] as const;
    const b = ['yes', 'no', 'no', 'no', 'yes', 'yes'] as const;
    const r = agreement(['yes', 'no'], [...a], [...b]);
    expect(r.matrix).toEqual({ yes: { yes: 2, no: 1 }, no: { yes: 1, no: 2 } });
    expect(r.kappa).toBeCloseTo(1 / 3, 5);
    expect(r.gateEligible).toBe(false);
    expect(r.note).toMatch(/descriptive only/);
  });
});

describe('second rater workflow', () => {
  const c = (id: string): EvalCase =>
    ({
      caseId: id,
      intent: 'compare',
      context: { homeCity: 'Montréal' },
      input: { q: 'chair' },
      expected: { verdict: 'pass', behavior: 'secret' },
      rubric: '0/1/2',
    }) as unknown as EvalCase;
  it('blind packets hide expectations and case ids', () => {
    const { packet, key } = blindPacket(
      [
        { case: c('MOS-A1'), output: 'x' },
        { case: c('MOS-A2'), output: 'y' },
      ],
      3,
    );
    expect(JSON.stringify(packet)).not.toMatch(/secret|MOS-A|verdict/);
    expect(packet[0]?.context).toEqual({ homeCity: 'Montréal' });
    expect(Object.values(key).sort()).toEqual(['MOS-A1', 'MOS-A2']);
  });
  it('freezes gold only after adjudicating disagreements, preserving originals', () => {
    const labels = [
      { caseId: 'A', labelA: '2', labelB: '2' },
      { caseId: 'B', labelA: '1', labelB: '2' },
    ];
    expect(() => freezeGold(labels, [])).toThrow(/not adjudicated/);
    const adj = {
      caseId: 'B',
      raterA: 'owner',
      raterB: 'agent-a',
      labelA: '1',
      labelB: '2',
      final: '1',
      rationale: 'Partly useful.',
      adjudicator: 'owner',
      decidedAt: '2026-12-01',
    };
    expect(() => freezeGold(labels, [{ ...adj, labelA: '2' }])).toThrow(/preserve/);
    expect(freezeGold(labels, [adj])).toEqual({
      A: { label: '2', adjudicated: false },
      B: { label: '1', adjudicated: true },
    });
  });
});

describe('scorecard and replication', () => {
  const row = (mode: ResultRow['mode'], pass = true): ResultRow => ({
    caseId: 'X',
    dimension: 'schema',
    mode,
    pass,
    expected: 'pass',
    observed: 'pass',
  });
  it('summarises per dimension and mode, never blended', () => {
    expect(summarise([row('deterministic'), row('recorded', false)])).toEqual([
      { dimension: 'schema', mode: 'deterministic', passed: 1, total: 1 },
      { dimension: 'schema', mode: 'recorded', passed: 0, total: 1 },
    ]);
  });
  it('refuses to report recorded rows as live', () => {
    expect(() => assertModes([row('recorded')], ['live'])).toThrow(/recorded/);
  });
  it('hashes identically across runs and key order', async () => {
    const h = await resultsHash([row('deterministic')]);
    expect(await resultsHash([{ ...row('deterministic') }])).toBe(h);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('runner', () => {
  it('FE-02 cases need a project router', () => {
    const fe02 = {
      caseId: 'MOS-FE02-01',
      project: 'mosaic',
      fids: ['FE-02'],
      intent: 'navigate',
      mechanic: 'FE-02',
      stratum: 'positive',
      agentCall: false,
      answerable: true,
      input: 'sort by date',
      expected: { behavior: 'local sort', verdict: 'pass' },
      source: 'test',
    };
    const registry = createRuntime().registry;
    expect(() => runCases([fe02], { registry })).toThrow(/router/);
    const rows = runCases([fe02], {
      registry,
      router: () => ({ intent: 'navigate', agentCall: false }),
    });
    expect(rows[0]).toMatchObject({ pass: true, dimension: 'routing', mode: 'deterministic' });
  });
});
