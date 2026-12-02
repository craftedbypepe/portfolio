// Atomic layered cost reservations (SF-12). Replaces the removed Race "check spend, then record it later"
// guardrail, which overspent under concurrency (SA-QA-07: up to $4.32 over a $1 cap in simulation).
//
// Every model call reserves its worst-case cost BEFORE it runs. One atomic step checks every layer
// (app/day, app/month, global/month) and holds the amount on all of them, or holds nothing. Afterwards the
// call settles (actual cost, clamped to the reservation), releases (call never happened), or is marked
// unknown (timeout: the hold stays until reconciliation, so unknown spend still blocks headroom).
// Amounts are integer micro-dollars. Cap amounts are configuration and have no defaults.
import type { UpstashClient } from './upstash.js';

export const MICRO = 1_000_000;
export const usdToMicro = (usd: number) => Math.ceil(usd * MICRO);

export interface CostLayer {
  key: string;
  limitMicro: number;
  ttlS: number;
}

export type ReserveResult =
  | { ok: true; amountMicro: number; replayed: boolean }
  | { ok: false; reason: 'cap_exceeded'; layer: string; usedMicro: number };

export type ReservationState = 'held' | 'settled' | 'released' | 'unknown';

export interface SettleResult {
  ok: boolean;
  state: ReservationState | 'missing';
  chargedMicro?: number;
  /** True when the reported cost exceeded the reservation and was clamped. */
  overrun?: boolean;
}

export interface CostLedger {
  reserve(
    requestId: string,
    amountMicro: number,
    layers: readonly CostLayer[],
  ): Promise<ReserveResult>;
  settle(
    requestId: string,
    actualMicro: number,
    layers: readonly CostLayer[],
  ): Promise<SettleResult>;
  release(requestId: string, layers: readonly CostLayer[]): Promise<SettleResult>;
  markUnknown(requestId: string): Promise<SettleResult>;
  /** Spent and held on one layer (for status pages and tests). */
  usage(layerKey: string): Promise<{ spentMicro: number; heldMicro: number }>;
}

const DAY_S = 86_400;
const RESERVATION_TTL_S = 40 * DAY_S;

export interface CostCaps {
  appDayMicro: number;
  appMonthMicro: number;
  globalMonthMicro: number;
}

/** The three approved layers for one app at a given time (UTC periods). */
export function costLayers(app: string, caps: CostCaps, now: Date): CostLayer[] {
  const day = now.toISOString().slice(0, 10);
  const month = now.toISOString().slice(0, 7);
  return [
    { key: `cost:app:${app}:day:${day}`, limitMicro: caps.appDayMicro, ttlS: 2 * DAY_S },
    { key: `cost:app:${app}:month:${month}`, limitMicro: caps.appMonthMicro, ttlS: 35 * DAY_S },
    { key: `cost:global:month:${month}`, limitMicro: caps.globalMonthMicro, ttlS: 35 * DAY_S },
  ];
}

const assertAmount = (n: number) => {
  if (!Number.isSafeInteger(n) || n < 0)
    throw new Error(`Amount must be a non-negative integer of micro-dollars, got ${n}`);
};

// ---------- memory implementation (tests, local dev) ----------
// Single-threaded JS gives atomicity for free as long as each operation has no await inside it.

export class MemoryCostLedger implements CostLedger {
  private readonly layers = new Map<string, { spent: number; held: number; expiresAt: number }>();
  private readonly reservations = new Map<
    string,
    { amount: number; state: ReservationState; layers: string[] }
  >();
  constructor(private readonly now: () => number = Date.now) {}

  private layer(key: string, ttlS: number) {
    let l = this.layers.get(key);
    if (!l || l.expiresAt <= this.now())
      this.layers.set(key, (l = { spent: 0, held: 0, expiresAt: this.now() + ttlS * 1000 }));
    return l;
  }

  async reserve(
    requestId: string,
    amountMicro: number,
    layers: readonly CostLayer[],
  ): Promise<ReserveResult> {
    assertAmount(amountMicro);
    const existing = this.reservations.get(requestId);
    if (existing) return { ok: true, amountMicro: existing.amount, replayed: true };
    for (const l of layers) {
      const cur = this.layer(l.key, l.ttlS);
      if (cur.spent + cur.held + amountMicro > l.limitMicro)
        return { ok: false, reason: 'cap_exceeded', layer: l.key, usedMicro: cur.spent + cur.held };
    }
    for (const l of layers) this.layer(l.key, l.ttlS).held += amountMicro;
    this.reservations.set(requestId, {
      amount: amountMicro,
      state: 'held',
      layers: layers.map((l) => l.key),
    });
    return { ok: true, amountMicro, replayed: false };
  }

  private finish(
    requestId: string,
    actualMicro: number,
    state: 'settled' | 'released',
  ): SettleResult {
    const r = this.reservations.get(requestId);
    if (!r) return { ok: false, state: 'missing' };
    if (r.state === 'settled' || r.state === 'released') return { ok: true, state: r.state };
    const charged = Math.min(Math.max(0, actualMicro), r.amount);
    for (const key of r.layers) {
      const l = this.layers.get(key);
      if (!l) continue;
      l.held -= r.amount;
      l.spent += charged;
    }
    r.state = state;
    return { ok: true, state, chargedMicro: charged, overrun: actualMicro > r.amount };
  }

  async settle(requestId: string, actualMicro: number) {
    assertAmount(actualMicro);
    return this.finish(requestId, actualMicro, 'settled');
  }
  async release(requestId: string) {
    return this.finish(requestId, 0, 'released');
  }
  async markUnknown(requestId: string): Promise<SettleResult> {
    const r = this.reservations.get(requestId);
    if (!r) return { ok: false, state: 'missing' };
    if (r.state === 'held') r.state = 'unknown';
    return { ok: true, state: r.state };
  }
  async usage(layerKey: string) {
    const l = this.layers.get(layerKey);
    return { spentMicro: l?.spent ?? 0, heldMicro: l?.held ?? 0 };
  }
}

// ---------- Upstash implementation (production) ----------
// Each operation is ONE Lua script, so Redis runs it atomically. Layer keys are passed in KEYS every time.

export const RESERVE_LUA = `
local res = KEYS[1]
local amount = tonumber(ARGV[1])
local existing = redis.call('HGET', res, 'amount')
if existing then return {1, tonumber(existing), 1} end
for i = 2, #KEYS do
  local limit = tonumber(ARGV[2 + (i - 2) * 2 + 1])
  local spent = tonumber(redis.call('HGET', KEYS[i], 'spent') or '0')
  local held = tonumber(redis.call('HGET', KEYS[i], 'held') or '0')
  if spent + held + amount > limit then return {0, i - 1, spent + held} end
end
for i = 2, #KEYS do
  local ttl = tonumber(ARGV[2 + (i - 2) * 2 + 2])
  redis.call('HINCRBY', KEYS[i], 'held', amount)
  if redis.call('TTL', KEYS[i]) < 0 then redis.call('EXPIRE', KEYS[i], ttl) end
end
redis.call('HSET', res, 'amount', amount, 'state', 'held')
redis.call('EXPIRE', res, tonumber(ARGV[2]))
return {1, amount, 0}
`;

export const FINISH_LUA = `
local res = KEYS[1]
local state = redis.call('HGET', res, 'state')
if not state then return {0, 'missing'} end
if state == 'settled' or state == 'released' then return {1, state} end
local amount = tonumber(redis.call('HGET', res, 'amount'))
local actual = tonumber(ARGV[1])
local charged = actual
if charged > amount then charged = amount end
if charged < 0 then charged = 0 end
for i = 2, #KEYS do
  redis.call('HINCRBY', KEYS[i], 'held', -amount)
  redis.call('HINCRBY', KEYS[i], 'spent', charged)
end
redis.call('HSET', res, 'state', ARGV[2], 'charged', charged)
local overrun = 0
if actual > amount then overrun = 1 end
return {1, ARGV[2], charged, overrun}
`;

export const UNKNOWN_LUA = `
local state = redis.call('HGET', KEYS[1], 'state')
if not state then return {0, 'missing'} end
if state == 'held' then redis.call('HSET', KEYS[1], 'state', 'unknown'); state = 'unknown' end
return {1, state}
`;

export class UpstashCostLedger implements CostLedger {
  constructor(private readonly redis: UpstashClient) {}

  private resKey = (requestId: string) => `cost:res:${requestId}`;

  async reserve(
    requestId: string,
    amountMicro: number,
    layers: readonly CostLayer[],
  ): Promise<ReserveResult> {
    assertAmount(amountMicro);
    const args = [
      String(amountMicro),
      String(RESERVATION_TTL_S),
      ...layers.flatMap((l) => [String(l.limitMicro), String(l.ttlS)]),
    ];
    const r = (await this.redis.eval(
      RESERVE_LUA,
      [this.resKey(requestId), ...layers.map((l) => l.key)],
      args,
    )) as number[];
    if (r[0] === 1) return { ok: true, amountMicro: Number(r[1]), replayed: r[2] === 1 };
    const layer = layers[Number(r[1]) - 1];
    return {
      ok: false,
      reason: 'cap_exceeded',
      layer: layer?.key ?? 'unknown',
      usedMicro: Number(r[2]),
    };
  }

  private async finish(
    requestId: string,
    actualMicro: number,
    state: 'settled' | 'released',
    layers: readonly CostLayer[],
  ) {
    const r = (await this.redis.eval(
      FINISH_LUA,
      [this.resKey(requestId), ...layers.map((l) => l.key)],
      [String(actualMicro), state],
    )) as [number, string, number?, number?];
    if (r[0] === 0) return { ok: false, state: 'missing' as const };
    return r.length > 2
      ? {
          ok: true,
          state: r[1] as ReservationState,
          chargedMicro: Number(r[2]),
          overrun: r[3] === 1,
        }
      : { ok: true, state: r[1] as ReservationState };
  }

  settle(requestId: string, actualMicro: number, layers: readonly CostLayer[]) {
    assertAmount(actualMicro);
    return this.finish(requestId, actualMicro, 'settled', layers);
  }
  release(requestId: string, layers: readonly CostLayer[]) {
    return this.finish(requestId, 0, 'released', layers);
  }
  async markUnknown(requestId: string): Promise<SettleResult> {
    const r = (await this.redis.eval(UNKNOWN_LUA, [this.resKey(requestId)], [])) as [
      number,
      string,
    ];
    return r[0] === 0
      ? { ok: false, state: 'missing' }
      : { ok: true, state: r[1] as ReservationState };
  }
  async usage(layerKey: string) {
    const [spent, held] = (await this.redis.command(['HMGET', layerKey, 'spent', 'held'])) as (
      string | null
    )[];
    return { spentMicro: Number(spent ?? 0), heldMicro: Number(held ?? 0) };
  }
}
