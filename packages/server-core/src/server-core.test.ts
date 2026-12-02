import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  acquireSlot,
  configFromEnv,
  describeConfig,
  hit,
  InputError,
  issueSessionToken,
  KILL_SWITCH_KEY,
  LiveGate,
  MemoryCostLedger,
  MemoryCounterStore,
  parseInput,
  readCookie,
  resolveSafeUrl,
  verifySessionToken,
  verifyTurnstile,
  visitorId,
  type ServerConfig,
} from './index.js';

const SECRET = 'x'.repeat(40);
const NOW = new Date('2026-12-01T12:00:00Z');

describe('sessions', () => {
  it('issues tokens that verify, and rejects tampering and expiry', () => {
    const { id, token } = issueSessionToken(SECRET, NOW.getTime());
    expect(id).toMatch(/^ses_[A-Za-z0-9_-]{32}$/);
    expect(verifySessionToken(SECRET, token, NOW.getTime())).toBe(id);
    expect(
      verifySessionToken(
        SECRET,
        token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')),
        NOW.getTime(),
      ),
    ).toBeNull();
    expect(verifySessionToken('y'.repeat(40), token, NOW.getTime())).toBeNull();
    expect(verifySessionToken(SECRET, token, NOW.getTime() + 3 * 3_600_000)).toBeNull();
    expect(verifySessionToken(SECRET, undefined, NOW.getTime())).toBeNull();
  });
  it('refuses a short secret and never stores raw IPs', () => {
    expect(() => issueSessionToken('short', 0)).toThrow(/32 characters/);
    expect(visitorId(SECRET, '203.0.113.7')).not.toContain('203');
  });
  it('reads cookies', () => {
    expect(readCookie('a=1; p27_session=abc%2Edef; b=2', 'p27_session')).toBe('abc.def');
  });
});

describe('Turnstile boundary (no network)', () => {
  const fake = (body: object) => vi.fn(async () => new Response(JSON.stringify(body)));
  it('passes only a successful, matching verification', async () => {
    const opts = {
      secret: 's',
      token: 't',
      expectedHostname: 'p27.example',
      expectedAction: 'live',
    };
    expect(
      await verifyTurnstile(opts, fake({ success: true, hostname: 'p27.example', action: 'live' })),
    ).toEqual({ success: true });
    expect(await verifyTurnstile(opts, fake({ success: false }))).toMatchObject({
      reason: 'rejected',
    });
    expect(
      await verifyTurnstile(
        opts,
        fake({ success: true, hostname: 'evil.example', action: 'live' }),
      ),
    ).toMatchObject({ reason: 'wrong_hostname' });
    expect(
      await verifyTurnstile({ ...opts, token: undefined }, fake({ success: true })),
    ).toMatchObject({ reason: 'missing_token' });
    expect(
      await verifyTurnstile(
        opts,
        vi.fn(async () => Promise.reject(new Error('offline'))),
      ),
    ).toMatchObject({ reason: 'network_error' });
  });
});

describe('input and URL safety', () => {
  it('parses bodies with a size cap and a strict schema', () => {
    const schema = z.strictObject({ message: z.string().max(500) });
    expect(parseInput(schema, '{"message":"hi"}')).toEqual({ message: 'hi' });
    expect(() => parseInput(schema, '{"message":"hi","x":1}')).toThrow(InputError);
    expect(() => parseInput(schema, 'nope')).toThrow(/not JSON/);
    expect(() => parseInput(schema, 'x'.repeat(20_000))).toThrow(/limit/);
  });
  it.each([
    ['http://images.metmuseum.org/a.jpg', /https/],
    ['https://169.254.169.254/latest/meta-data', /IP literals/],
    ['https://[::1]/', /IP literals/],
    ['https://localhost/', /local hosts/],
    ['https://u:p@images.metmuseum.org/', /Credentials/],
    ['https://images.metmuseum.org:8443/', /port/],
    ['https://evil.example/', /not allowlisted/],
  ])('blocks %s', (url, msg) => {
    expect(() => resolveSafeUrl(url, ['images.metmuseum.org'])).toThrow(msg);
  });
  it('allows an allowlisted https host', () => {
    expect(
      resolveSafeUrl('https://images.metmuseum.org/a.jpg', ['images.metmuseum.org']).href,
    ).toBe('https://images.metmuseum.org/a.jpg');
  });
});

describe('config', () => {
  it('has no default cap amounts and never exposes secret values', () => {
    const c = configFromEnv({
      LIVE_AI_ENABLED: 'true',
      SESSION_SECRET: SECRET,
      COST_CAP_APP_DAY_USD: '1',
    });
    expect(c.caps).toBeNull();
    expect(JSON.stringify(describeConfig(c))).not.toContain(SECRET);
    const full = configFromEnv({
      COST_CAP_APP_DAY_USD: '1',
      COST_CAP_APP_MONTH_USD: '8',
      COST_CAP_GLOBAL_MONTH_USD: '30',
    });
    expect(full.caps).toEqual({
      appDayMicro: 1_000_000,
      appMonthMicro: 8_000_000,
      globalMonthMicro: 30_000_000,
    });
    expect(configFromEnv({ COST_CAP_APP_DAY_USD: '-1' }).caps).toBeNull();
  });
});

describe('rate and concurrency limits', () => {
  it('fixed windows reset on the next window', async () => {
    const store = new MemoryCounterStore();
    const w = { limit: 2, windowS: 60 };
    const t = new Date('2026-12-01T12:00:10Z');
    expect((await hit(store, 'k', w, t)).allowed).toBe(true);
    expect((await hit(store, 'k', w, t)).allowed).toBe(true);
    expect((await hit(store, 'k', w, t)).allowed).toBe(false);
    expect((await hit(store, 'k', w, new Date('2026-12-01T12:01:01Z'))).allowed).toBe(true);
  });
  it('allows one in-flight call per session', async () => {
    const store = new MemoryCounterStore();
    const a = await acquireSlot(store, 's', 1);
    expect(await acquireSlot(store, 's', 1)).toBeNull();
    await a?.release();
    await a?.release(); // idempotent
    expect(await acquireSlot(store, 's', 1)).not.toBeNull();
  });
});

describe('LiveGate', () => {
  const base: ServerConfig = {
    liveRequested: true,
    sessionSecret: SECRET,
    turnstileSecret: 'ts',
    upstash: null,
    caps: { appDayMicro: 100_000, appMonthMicro: 1_000_000, globalMonthMicro: 3_000_000 },
  };
  const gate = (
    config: Partial<ServerConfig> = {},
    counters = new MemoryCounterStore(),
    ledger = new MemoryCostLedger(),
  ) =>
    new LiveGate({
      app: 'mosaic',
      config: { ...base, ...config },
      counters,
      ledger,
      now: () => NOW,
    });
  const req = (n: number) => ({
    requestId: `r${n}`,
    sessionId: 'ses_abcdefgh12',
    visitor: 'v1',
    estimateMicro: 20_000,
  });

  it('stays in demo mode until enabled, configured and capped', async () => {
    expect(await gate({ liveRequested: false }).status()).toEqual({
      live: false,
      reason: 'disabled',
    });
    expect(await gate({ turnstileSecret: null }).status()).toEqual({
      live: false,
      reason: 'not-configured',
    });
    expect(await gate({ caps: null }).status()).toEqual({
      live: false,
      reason: 'caps-not-approved',
    });
    const counters = new MemoryCounterStore();
    await counters.set(KILL_SWITCH_KEY, 'false');
    expect(await gate({}, counters).status()).toEqual({ live: false, reason: 'kill-switch' });
    expect(await gate().status()).toEqual({ live: true });
  });

  it('reserves before the call and settles after; caps send later calls to demo', async () => {
    const ledger = new MemoryCostLedger();
    const g = gate({}, new MemoryCounterStore(), ledger);
    for (let i = 0; i < 5; i++) {
      const r = await g.begin(req(i));
      expect(r.ok).toBe(true);
      if (r.ok) await r.call.finish({ actualMicro: 20_000 });
    }
    expect(await g.begin(req(9))).toMatchObject({ ok: false, reason: 'cap-exceeded' });
  });

  it('blocks a second concurrent call in the same session, and releases on failure', async () => {
    const g = gate();
    const first = await g.begin(req(1));
    expect(await g.begin(req(2))).toEqual({ ok: false, reason: 'busy' });
    if (first.ok) await first.call.finish('failed');
    expect((await g.begin(req(3))).ok).toBe(true);
  });

  it('rate-limits a session', async () => {
    const g = gate({
      caps: { appDayMicro: 10_000_000, appMonthMicro: 10_000_000, globalMonthMicro: 10_000_000 },
    });
    for (let i = 0; i < 10; i++) {
      const r = await g.begin(req(i));
      if (r.ok) await r.call.finish({ actualMicro: 1 });
    }
    expect(await g.begin(req(99))).toEqual({ ok: false, reason: 'rate-limit' });
  });
});
