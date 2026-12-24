/**
 * /api/availability/ping/unsubscribe?token=… — STOP for the availability ping
 * (CAN-SPAM / RFC 8058 one-click).
 *
 * - GET  (link in the email footer): shows a confirmation page with one button.
 *        It CHANGES NOTHING. Mail security gateways open every link in a message
 *        before the person sees it; a GET that opted the contact out would
 *        silently unsubscribe a home that never asked to stop.
 * - POST from that button (form field confirm=1): opts the contact out and
 *        shows the result page. No login.
 * - POST (List-Unsubscribe-Post from Gmail / Apple Mail): opts out + 200 JSON,
 *        exactly as before.
 *
 * Opting out is idempotent and immediate: optedIn=false on the contact, so the
 * weekly run never picks them again. The ping token IS the authorization.
 */

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { applyPingReply, reportPingError } from '@/lib/availability/ping-engine';
import { prisma } from '@/lib/prisma';

async function stop(token: string | null): Promise<{ facilityName: string | null; done: boolean }> {
  if (!token) return { facilityName: null, done: false };
  const r = await applyPingReply({ token, raw: 'STOP', via: 'link' });
  if (r.ok) return { facilityName: r.facilityName, done: true };
  if (r.error === 'invalid') return { facilityName: null, done: false };
  // Already answered / expired: still honour the opt-out on the contact itself.
  const ping = await prisma.availabilityPing.findUnique({ where: { token }, select: { contactId: true, home: { select: { name: true } } } });
  if (ping) {
    await prisma.availabilityContact.update({ where: { id: ping.contactId }, data: { optedIn: false, optedOutAt: new Date() } });
    return { facilityName: ping.home.name, done: true };
  }
  return { facilityName: null, done: false };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** `body` is trusted markup built here; every value interpolated into it is escaped by the caller. */
function page(title: string, body: string, status: number, testid: string): NextResponse {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head>
<body style="font-family:Arial,sans-serif;color:#1f2937;max-width:520px;margin:64px auto;padding:0 20px;text-align:center;line-height:1.6" data-testid="${testid}">
  <h2 style="color:#0d9488">${escapeHtml(title)}</h2>
  ${body}
  <p style="color:#9ca3af;font-size:13px">CareLinkAI</p>
</body></html>`;
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const done = (facilityName: string | null) =>
  page('You are opted out', `<p>We will not send availability emails${facilityName ? ` for ${escapeHtml(facilityName)}` : ''} again.</p>`, 200, 'unsubscribe-done');
const invalid = () =>
  page('Link not recognized', '<p>This opt-out link is invalid. Reply STOP to any availability email and we will stop.</p>', 400, 'unsubscribe-invalid');

/** Read only. Shows the confirm button, or the current state if the contact is already opted out. */
export async function GET(request: NextRequest) {
  try {
    const token = request.nextUrl.searchParams.get('token') || '';
    const ping = token
      ? await prisma.availabilityPing.findUnique({
          where: { token },
          select: { home: { select: { name: true } }, contact: { select: { optedIn: true } } },
        })
      : null;
    if (!ping) return invalid();
    if (!ping.contact.optedIn) return done(ping.home.name);
    const name = escapeHtml(ping.home.name);
    return page(
      'Stop the weekly availability email?',
      `<p>You will no longer get the weekly "open beds" question for ${name}. Your listing stays up.</p>
  <form method="post" action="/api/availability/ping/unsubscribe?token=${encodeURIComponent(token)}">
    <input type="hidden" name="confirm" value="1">
    <button type="submit" data-testid="unsubscribe-confirm" style="margin:8px 0 20px;padding:12px 22px;border:0;border-radius:8px;background:#0d9488;color:#fff;font-size:15px;font-weight:600;cursor:pointer">Yes, stop these emails</button>
  </form>
  <p style="color:#6b7280;font-size:13px">Opened this by mistake? Close the page. Nothing has changed.</p>`,
      200,
      'unsubscribe-confirm-page',
    );
  } catch (error) {
    reportPingError(error);
    return page('Something went wrong', '<p>Please reply STOP to the email instead.</p>', 500, 'unsubscribe-error');
  }
}

export async function POST(request: NextRequest) {
  let fromButton = false;
  try {
    let token = request.nextUrl.searchParams.get('token');
    const form = await request.formData().catch(() => null);
    fromButton = form?.get('confirm') === '1';
    if (!token) token = form ? String(form.get('token') ?? '') : '';
    const r = await stop(token || null);
    if (fromButton) return r.done ? done(r.facilityName) : invalid();
    return NextResponse.json({ ok: r.done }, { status: r.done ? 200 : 400 });
  } catch (error) {
    reportPingError(error);
    if (fromButton) return page('Something went wrong', '<p>Please reply STOP to the email instead.</p>', 500, 'unsubscribe-error');
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
