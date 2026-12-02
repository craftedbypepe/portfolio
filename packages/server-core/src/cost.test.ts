import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  costLayers,
  MemoryCostLedger,
  MemoryCounterStore,
  upstashClient,
  UpstashCostLedger,
  type CostLedger,
} from './index.js';
import { RespClient, upstashFetch } from './test/redis.js';

const caps = { appDayMicro: 1_000_000, appMonthMicro: 8_000_000, globalMonthMicro: 30_000_000 }; // test values only
const NOW = new Date('2026-12-01T12:00:00Z');
const layers = costLayers('mosaic', caps, NOW);
const CENT = 10_000;

const REDIS_URL = process.env['REDIS_URL'];
let resp: RespClient | null = null;

const implementations: [string, () => Promise<CostLedger>][] = [
  ['memory', async () => new MemoryCostLedger()],
];
if (REDIS_URL)
  implementations.push([
    'upstash (Lua on real Redis)',
    async () => {
      resp ??= await RespClient.connect(REDIS_URL, 1);
      await resp.send(['FLUSHDB']);
      return new UpstashCostLedger(
        upstashClient('https://fake-upstash.test', 'test-token', upstashFetch(resp)),
      );
    },
  ]);

beforeAll(() => {
  if (!REDIS_URL)
    console.warn('REDIS_URL not set: the Upstash Lua contract tests are SKIPPED (they run in CI).');
});
afterAll(() => resp?.close());

describe.each(implementations)('CostLedger contract: %s', (_name, make) => {
  it('reserves on every layer at once, or not at all', async () => {
    const ledger = await make();
    expect(await ledger.reserve('r1', 600_000, layers)).toEqual({
      ok: true,
      amountMicro: 600_000,
      replayed: false,
    });
    expect(await ledger.reserve('r2', 500_000, layers)).toMatchObject({
      ok: false,
      reason: 'cap_exceeded',
      layer: layers[0]?.key,
    });
    for (const l of layers)
      expect(await ledger.usage(l.key)).toEqual({ spentMicro: 0, heldMicro: 600_000 });
  });

  it('is idempotent per request id', async () => {
    const ledger = await make();
    await ledger.reserve('same', 400_000, layers);
    expect(await ledger.reserve('same', 400_000, layers)).toEqual({
      ok: true,
      amountMicro: 400_000,
      replayed: true,
    });
    expect((await ledger.usage(layers[0]!.key)).heldMicro).toBe(400_000);
  });

  it('settles the actual cost, clamped to the reservation, exactly once', async () => {
    const ledger = await make();
    await ledger.reserve('a', 300_000, layers);
    expect(await ledger.settle('a', 120_000, layers)).toEqual({
      ok: true,
      state: 'settled',
      chargedMicro: 120_000,
      overrun: false,
    });
    expect(await ledger.settle('a', 120_000, layers)).toEqual({ ok: true, state: 'settled' });
    await ledger.reserve('b', 100_000, layers);
    expect(await ledger.settle('b', 250_000, layers)).toMatchObject({
      chargedMicro: 100_000,
      overrun: true,
    });
    expect(await ledger.usage(layers[0]!.key)).toEqual({ spentMicro: 220_000, heldMicro: 0 });
  });

  it('release frees the hold; unknown outcomes keep blocking headroom until reconciled', async () => {
    const ledger = await make();
    await ledger.reserve('x', 500_000, layers);
    await ledger.release('x', layers);
    await ledger.reserve('y', 900_000, layers);
    expect(await ledger.markUnknown('y')).toEqual({ ok: true, state: 'unknown' });
    expect(await ledger.reserve('z', 200_000, layers)).toMatchObject({ ok: false });
    expect(await ledger.settle('y', 50_000, layers)).toMatchObject({
      state: 'settled',
      chargedMicro: 50_000,
    });
    expect(await ledger.reserve('z', 200_000, layers)).toMatchObject({ ok: true });
  });

  it('never exceeds any layer under 500 concurrent reservations', async () => {
    const ledger = await make();
    const results = await Promise.all(
      Array.from({ length: 500 }, (_, i) => ledger.reserve(`c${i}`, CENT, layers)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(100);
    const day = await ledger.usage(layers[0]!.key);
    expect(day.heldMicro + day.spentMicro).toBe(caps.appDayMicro);
  });

  it('reports a missing reservation instead of inventing one', async () => {
    const ledger = await make();
    expect(await ledger.settle('ghost', 10, layers)).toEqual({ ok: false, state: 'missing' });
  });
});

describe('why reservations: the removed check-then-record pattern overspends', () => {
  it('control: concurrent naive checks all pass before any spend is recorded', async () => {
    const store = new MemoryCounterStore();
    const naive = async () => {
      const spent = Number((await store.get('spend')) ?? 0);
      if (spent + CENT > caps.appDayMicro) return false;
      await new Promise((r) => setTimeout(r, 1)); // the model call
      await store.incr('spend', CENT, 60);
      return true;
    };
    const ok = (await Promise.all(Array.from({ length: 500 }, naive))).filter(Boolean).length;
    expect(ok).toBeGreaterThan(100);
    expect(Number(await store.get('spend'))).toBeGreaterThan(caps.appDayMicro);
  });
});
