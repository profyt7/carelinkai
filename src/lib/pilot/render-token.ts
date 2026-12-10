/**
 * Planner pilot — signed form-render timestamp (no third-party bot check).
 *
 * The page mints `<ms>.<hmac>` when it renders; the API refuses a submit that
 * arrives under MIN_FILL_MS after that (bots post instantly) or after MAX_AGE_MS.
 * HMAC-SHA256 with NEXTAUTH_SECRET, same pattern as the shortlist token. It
 * carries nothing about the visitor.
 */
import { createHmac, timingSafeEqual } from 'crypto';

export const PILOT_MIN_FILL_MS = 3_000;
export const PILOT_TOKEN_MAX_AGE_MS = 2 * 60 * 60 * 1000;

function secret(): string {
  return process.env['NEXTAUTH_SECRET'] ?? '';
}

function sign(ts: string, key: string): string {
  return createHmac('sha256', key).update(`pilot-request-render:${ts}`).digest('base64url');
}

/** Empty string when no secret is configured, so verification fails closed. */
export function mintPilotRenderToken(now: number = Date.now()): string {
  const key = secret();
  if (!key) return '';
  const ts = String(Math.floor(now));
  return `${ts}.${sign(ts, key)}`;
}

export type PilotRenderTokenResult = 'ok' | 'invalid' | 'too_fast' | 'expired';

export function verifyPilotRenderToken(token: unknown, now: number = Date.now()): PilotRenderTokenResult {
  const key = secret();
  if (!key || typeof token !== 'string') return 'invalid';
  const m = /^(\d{10,16})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return 'invalid';
  const expected = Buffer.from(sign(m[1]!, key));
  const got = Buffer.from(m[2]!);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return 'invalid';
  const age = now - Number(m[1]);
  if (age < PILOT_MIN_FILL_MS) return 'too_fast';
  if (age > PILOT_TOKEN_MAX_AGE_MS) return 'expired';
  return 'ok';
}
