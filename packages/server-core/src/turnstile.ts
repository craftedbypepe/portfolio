// Cloudflare Turnstile server-side verification (the human check before any live AI). The boundary is this one
// function: tests inject fetch, so no network is touched. Fails closed on any error or timeout.
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export interface TurnstileResult {
  success: boolean;
  reason?: 'missing_token' | 'rejected' | 'wrong_hostname' | 'wrong_action' | 'network_error';
}

export async function verifyTurnstile(
  opts: {
    secret: string;
    token: string | undefined;
    ip?: string;
    expectedHostname?: string;
    expectedAction?: string;
    timeoutMs?: number;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<TurnstileResult> {
  if (!opts.token || opts.token.length > 2048) return { success: false, reason: 'missing_token' };
  const form = new URLSearchParams({ secret: opts.secret, response: opts.token });
  if (opts.ip) form.set('remoteip', opts.ip);
  try {
    const res = await fetchImpl(VERIFY_URL, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 5_000),
    });
    const body = (await res.json()) as { success?: boolean; hostname?: string; action?: string };
    if (body.success !== true) return { success: false, reason: 'rejected' };
    if (opts.expectedHostname && body.hostname !== opts.expectedHostname)
      return { success: false, reason: 'wrong_hostname' };
    if (opts.expectedAction && body.action !== opts.expectedAction)
      return { success: false, reason: 'wrong_action' };
    return { success: true };
  } catch {
    return { success: false, reason: 'network_error' };
  }
}
