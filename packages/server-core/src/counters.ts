// Counters for rate limits, concurrency and the kill switch (SF-12, SF-13). Memory for tests and local dev,
// Upstash in production; the same contract is tested against both.
import type { UpstashClient } from './upstash.js';

export interface CounterStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlS?: number): Promise<void>;
  /** Atomic increment; sets the expiry only when the key is new. Returns the new value. */
  incr(key: string, by: number, ttlS: number): Promise<number>;
}

export class MemoryCounterStore implements CounterStore {
  private readonly values = new Map<string, { value: string; expiresAt: number | null }>();
  constructor(private readonly now: () => number = Date.now) {}

  async get(key: string) {
    const e = this.values.get(key);
    if (!e) return null;
    if (e.expiresAt !== null && e.expiresAt <= this.now()) {
      this.values.delete(key);
      return null;
    }
    return e.value;
  }
  async set(key: string, value: string, ttlS?: number) {
    this.values.set(key, { value, expiresAt: ttlS ? this.now() + ttlS * 1000 : null });
  }
  async incr(key: string, by: number, ttlS: number) {
    const cur = await this.get(key);
    const next = Number(cur ?? 0) + by;
    const existing = cur === null ? null : (this.values.get(key)?.expiresAt ?? null);
    this.values.set(key, { value: String(next), expiresAt: existing ?? this.now() + ttlS * 1000 });
    return next;
  }
}

export class UpstashCounterStore implements CounterStore {
  constructor(private readonly redis: UpstashClient) {}
  async get(key: string) {
    const v = await this.redis.command(['GET', key]);
    return typeof v === 'string' ? v : v === null ? null : String(v);
  }
  async set(key: string, value: string, ttlS?: number) {
    await this.redis.command(ttlS ? ['SET', key, value, 'EX', ttlS] : ['SET', key, value]);
  }
  async incr(key: string, by: number, ttlS: number) {
    const [value] = await this.redis.pipeline([
      ['INCRBY', key, Math.round(by)],
      ['EXPIRE', key, ttlS, 'NX'],
    ]);
    return Number(value);
  }
}

export interface Window {
  limit: number;
  windowS: number;
}

/** Fixed-window limit. Returns whether this hit is allowed and how many remain. */
export async function hit(store: CounterStore, key: string, w: Window, now: Date) {
  const bucket = Math.floor(now.getTime() / 1000 / w.windowS);
  const n = await store.incr(`rl:${key}:${w.windowS}:${bucket}`, 1, w.windowS + 5);
  return { allowed: n <= w.limit, remaining: Math.max(0, w.limit - n) };
}

/**
 * Concurrency protection: at most `limit` in-flight calls per key. The slot auto-expires so a crashed
 * function cannot hold it forever. Always call release() in a finally block.
 */
export async function acquireSlot(store: CounterStore, key: string, limit: number, ttlS = 120) {
  const k = `inflight:${key}`;
  const n = await store.incr(k, 1, ttlS);
  if (n > limit) {
    await store.incr(k, -1, ttlS);
    return null;
  }
  let released = false;
  return {
    release: async () => {
      if (released) return;
      released = true;
      await store.incr(k, -1, ttlS);
    },
  };
}
