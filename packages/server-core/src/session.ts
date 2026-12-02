// Signed live-session tokens and anonymous visitor ids (SF-13). No accounts, no personal data stored: a visitor
// id is a salted hash of the IP, and the raw IP is never persisted. Adapted from the removed Race API (SIE-69).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'p27_session';
export const SESSION_TTL_S = 2 * 3_600;

const sign = (secret: string, data: string) =>
  createHmac('sha256', secret).update(data).digest('base64url');

/** Session ids use genui's event format (`ses_` + 32 base64url chars). */
export function issueSessionToken(secret: string, nowMs: number, ttlS = SESSION_TTL_S) {
  if (secret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  const id = `ses_${randomBytes(24).toString('base64url')}`;
  const exp = Math.floor(nowMs / 1000) + ttlS;
  const data = `${id}.${exp}`;
  return { id, token: `${data}.${sign(secret, data)}`, expiresAt: exp };
}

/** The session id if the token is genuine and unexpired; null otherwise. Constant-time comparison. */
export function verifySessionToken(
  secret: string,
  token: string | undefined,
  nowMs: number,
): string | null {
  if (!token || token.length > 200) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [id, exp, sig] = parts as [string, string, string];
  if (!/^ses_[A-Za-z0-9_-]{8,64}$/.test(id) || !/^\d{1,12}$/.test(exp)) return null;
  const expected = Buffer.from(sign(secret, `${id}.${exp}`));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(exp) * 1000 <= nowMs) return null;
  return id;
}

export const visitorId = (secret: string, ip: string): string =>
  createHash('sha256').update(`${secret}:visitor:${ip}`).digest('hex').slice(0, 24);

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name)
      return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export const sessionCookie = (token: string, ttlS = SESSION_TTL_S) =>
  `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/api; Max-Age=${ttlS}; HttpOnly; Secure; SameSite=Strict`;
