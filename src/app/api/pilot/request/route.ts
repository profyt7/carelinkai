/**
 * POST /api/pilot/request — the planner pilot's public request form.
 *
 * Public, no session. Accepts fixed codes plus the planner's own first name,
 * last name and work email (src/lib/pilot/request-schema.ts); any other key is
 * a 400. No patient field exists on this path. Sends no email or text and
 * contacts no facility. Paused by default (admin switch, src/lib/pilot/pause.ts).
 *
 * The success body is the same whether the email is new, already has an
 * account, or repeats an earlier request, so it cannot be used to look up
 * who has an account.
 */

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/rate-limit';
import { clientIp } from '@/lib/concierge/intake-schema';
import { captureError } from '@/lib/sentry';
import { createPilotRequest } from '@/lib/pilot/create-request';
import { isPilotPaused } from '@/lib/pilot/pause';
import { verifyPilotRenderToken } from '@/lib/pilot/render-token';
import { PILOT_HONEYPOT_FIELD, pilotRequestSchema } from '@/lib/pilot/request-schema';

const IP_LIMIT = 5; // per 10 minutes
const EMAIL_LIMIT = 3; // per hour
const ipLimiter = rateLimit({ interval: 10 * 60 * 1000, limit: IP_LIMIT });
const emailLimiter = rateLimit({ interval: 60 * 60 * 1000, limit: EMAIL_LIMIT, uniqueTokenPerInterval: 2000 });

const ACCEPTED = { ok: true } as const;
const tooMany = () => NextResponse.json({ error: 'Too many requests. Please try again later.', code: 'RATE_LIMITED' }, { status: 429 });
const paused = () => NextResponse.json({ error: 'Requests are not open right now.', code: 'PILOT_PAUSED' }, { status: 503 });

export async function POST(request: NextRequest) {
  try {
    await ipLimiter.check(IP_LIMIT, `pilot-request:${clientIp(request)}`);
  } catch {
    return tooMany();
  }

  // Checked before the body is read: while paused nothing submitted is parsed or stored.
  if (await isPilotPaused()) return paused();

  const parsed = pilotRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    // Field names only. Never echo a submitted value back.
    const fields = Array.from(new Set(parsed.error.issues.map((i) => String(i.path[0] ?? (i.code === 'unrecognized_keys' ? 'unknown_field' : 'body')))));
    return NextResponse.json({ error: 'Please check the form and try again.', code: 'INVALID', fields }, { status: 400 });
  }
  const { renderToken, [PILOT_HONEYPOT_FIELD]: honeypot, ...fields } = parsed.data;

  // Bots: a filled honeypot or an instant submit gets the normal answer and nothing is stored.
  if (honeypot) return NextResponse.json(ACCEPTED);
  const token = verifyPilotRenderToken(renderToken);
  if (token === 'too_fast') return NextResponse.json(ACCEPTED);
  if (token !== 'ok') {
    return NextResponse.json({ error: 'This form has expired. Reload the page and try again.', code: 'FORM_EXPIRED' }, { status: 400 });
  }

  try {
    await emailLimiter.check(EMAIL_LIMIT, `pilot-request-email:${fields.email}`);
  } catch {
    return tooMany();
  }

  try {
    const { outcome } = await createPilotRequest(fields);
    if (outcome === 'paused') return paused();
    if (outcome === 'cap_reached') {
      return NextResponse.json({ error: 'The pilot is full for this week. Please try again next week.', code: 'PILOT_FULL' }, { status: 409 });
    }
    return NextResponse.json(ACCEPTED); // created | unconfirmed | duplicate | ignored: indistinguishable on purpose
  } catch (error) {
    captureError(error instanceof Error ? error : new Error('pilot request failed'), { tags: { route: 'pilot:request' } });
    return NextResponse.json({ error: 'Something went wrong. Please try again.', code: 'ERROR' }, { status: 500 });
  }
}
