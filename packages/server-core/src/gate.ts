// The live-AI gate (SF-12). Every live model call goes through begin() → finish(). Anything missing, any limit
// reached, or any error sends the visitor to recorded demo mode. Live AI stays OFF until the owner enables it
// and approves cap amounts.
import { acquireSlot, hit, type CounterStore, type Window } from './counters.js';
import { costLayers, type CostLedger } from './cost.js';
import type { ServerConfig } from './config.js';

export type DemoReason =
  | 'disabled'
  | 'not-configured'
  | 'caps-not-approved'
  | 'kill-switch'
  | 'rate-limit'
  | 'busy'
  | 'cap-exceeded'
  | 'no-session'
  | 'bot-check-failed'
  | 'error';

export type LiveStatus = { live: true } | { live: false; reason: DemoReason };

export const KILL_SWITCH_KEY = 'live:enabled';

export interface GateLimits {
  requestsPerSession: Window;
  requestsPerVisitor: Window;
  sessionsPerVisitor: Window;
  concurrentPerSession: number;
}

/** Defaults carried from the approved SIE-69 guardrails; per-app overrides allowed. Not cost amounts. */
export const DEFAULT_LIMITS: GateLimits = {
  requestsPerSession: { limit: 10, windowS: 3_600 },
  requestsPerVisitor: { limit: 30, windowS: 86_400 },
  sessionsPerVisitor: { limit: 3, windowS: 86_400 },
  concurrentPerSession: 1,
};

export interface LiveCall {
  requestId: string;
  /** Call this exactly once: actual cost, 'failed' (provider never charged) or 'unknown' (timeout). */
  finish(outcome: { actualMicro: number } | 'failed' | 'unknown'): Promise<void>;
}

export class LiveGate {
  constructor(
    private readonly deps: {
      app: string;
      config: ServerConfig;
      counters: CounterStore | null;
      ledger: CostLedger | null;
      limits?: GateLimits;
      now?: () => Date;
    },
  ) {}

  private get limits() {
    return this.deps.limits ?? DEFAULT_LIMITS;
  }
  private now() {
    return this.deps.now?.() ?? new Date();
  }

  async status(): Promise<LiveStatus> {
    const { config, counters, ledger } = this.deps;
    if (!config.liveRequested) return { live: false, reason: 'disabled' };
    if (!counters || !ledger || !config.sessionSecret || !config.turnstileSecret)
      return { live: false, reason: 'not-configured' };
    if (!config.caps) return { live: false, reason: 'caps-not-approved' };
    try {
      if ((await counters.get(KILL_SWITCH_KEY)) === 'false')
        return { live: false, reason: 'kill-switch' };
      return { live: true };
    } catch {
      return { live: false, reason: 'error' };
    }
  }

  /** Counts a new live session for a visitor (called after Turnstile passes). */
  async allowNewSession(visitor: string): Promise<boolean> {
    if (!this.deps.counters) return false;
    return (
      await hit(
        this.deps.counters,
        `sessions:${visitor}`,
        this.limits.sessionsPerVisitor,
        this.now(),
      )
    ).allowed;
  }

  async begin(req: {
    requestId: string;
    sessionId: string;
    visitor: string;
    estimateMicro: number;
  }): Promise<{ ok: true; call: LiveCall } | { ok: false; reason: DemoReason; detail?: string }> {
    const status = await this.status();
    if (!status.live) return { ok: false, reason: status.reason };
    const counters = this.deps.counters as CounterStore;
    const ledger = this.deps.ledger as CostLedger;
    const caps = this.deps.config.caps as NonNullable<ServerConfig['caps']>;
    const now = this.now();
    try {
      const perSession = await hit(
        counters,
        `req:session:${req.sessionId}`,
        this.limits.requestsPerSession,
        now,
      );
      const perVisitor = await hit(
        counters,
        `req:visitor:${req.visitor}`,
        this.limits.requestsPerVisitor,
        now,
      );
      if (!perSession.allowed || !perVisitor.allowed) return { ok: false, reason: 'rate-limit' };
      const slot = await acquireSlot(
        counters,
        `session:${req.sessionId}`,
        this.limits.concurrentPerSession,
      );
      if (!slot) return { ok: false, reason: 'busy' };
      const layers = costLayers(this.deps.app, caps, now);
      const reserved = await ledger.reserve(req.requestId, req.estimateMicro, layers);
      if (!reserved.ok) {
        await slot.release();
        return { ok: false, reason: 'cap-exceeded', detail: reserved.layer };
      }
      let done = false;
      return {
        ok: true,
        call: {
          requestId: req.requestId,
          finish: async (outcome) => {
            if (done) return;
            done = true;
            try {
              if (outcome === 'failed') await ledger.release(req.requestId, layers);
              else if (outcome === 'unknown') await ledger.markUnknown(req.requestId);
              else await ledger.settle(req.requestId, outcome.actualMicro, layers);
            } finally {
              await slot.release();
            }
          },
        },
      };
    } catch {
      return { ok: false, reason: 'error' };
    }
  }
}
