// Server settings from the environment (SF-13). Secrets live only in server env (Vercel, local env file) and
// are never logged: describeConfig() reports which settings are present, never their values.
import { usdToMicro, type CostCaps } from './cost.js';

export interface ServerConfig {
  liveRequested: boolean;
  sessionSecret: string | null;
  turnstileSecret: string | null;
  upstash: { url: string; token: string } | null;
  /** Null unless ALL three caps are set: cap amounts are an owner decision and have no defaults. */
  caps: CostCaps | null;
}

const usd = (v: string | undefined): number | null => {
  if (v === undefined || !/^\d+(\.\d{1,6})?$/.test(v)) return null;
  const n = Number(v);
  return n > 0 && n <= 1_000 ? usdToMicro(n) : null;
};

export function configFromEnv(env: Record<string, string | undefined> = process.env): ServerConfig {
  // The Vercel Marketplace names Upstash's variables KV_REST_API_*; plain Upstash uses UPSTASH_REDIS_REST_*.
  const url = env['UPSTASH_REDIS_REST_URL'] ?? env['KV_REST_API_URL'];
  const token = env['UPSTASH_REDIS_REST_TOKEN'] ?? env['KV_REST_API_TOKEN'];
  const appDay = usd(env['COST_CAP_APP_DAY_USD']);
  const appMonth = usd(env['COST_CAP_APP_MONTH_USD']);
  const globalMonth = usd(env['COST_CAP_GLOBAL_MONTH_USD']);
  return {
    liveRequested: env['LIVE_AI_ENABLED'] === 'true',
    sessionSecret:
      env['SESSION_SECRET'] && env['SESSION_SECRET'].length >= 32 ? env['SESSION_SECRET'] : null,
    turnstileSecret: env['TURNSTILE_SECRET_KEY'] || null,
    upstash: url && token ? { url, token } : null,
    caps:
      appDay && appMonth && globalMonth
        ? { appDayMicro: appDay, appMonthMicro: appMonth, globalMonthMicro: globalMonth }
        : null,
  };
}

/** Safe to log: presence only. */
export const describeConfig = (c: ServerConfig) => ({
  liveRequested: c.liveRequested,
  sessionSecret: !!c.sessionSecret,
  turnstileSecret: !!c.turnstileSecret,
  upstash: !!c.upstash,
  caps: !!c.caps,
});
