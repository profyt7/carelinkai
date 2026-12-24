/**
 * @jest-environment node
 *
 * /api/availability/ping/unsubscribe — scanner-safe opt-out:
 *  - GET shows a confirmation page and changes nothing (a mail gateway that
 *    opens every link cannot unsubscribe a home);
 *  - the button on that page POSTs confirm=1 → opted out, HTML result;
 *  - the mail client's one-click POST (RFC 8058) still opts out and answers JSON;
 *  - repeating any of it is harmless; a bad token is refused.
 */

const applyPingReply = jest.fn();
jest.mock('@/lib/availability/ping-engine', () => ({
  applyPingReply: (a: unknown) => applyPingReply(a),
  reportPingError: jest.fn(),
}));
jest.mock('@/lib/prisma', () => ({
  prisma: {
    availabilityPing: { findUnique: jest.fn() },
    availabilityContact: { update: jest.fn() },
  },
}));

import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/availability/ping/unsubscribe/route';
import { prisma } from '@/lib/prisma';

const findPing = prisma.availabilityPing.findUnique as jest.Mock;
const updateContact = prisma.availabilityContact.update as jest.Mock;
const URL_ = 'http://localhost/api/availability/ping/unsubscribe';

const get = (token?: string) => GET(new NextRequest(token === undefined ? URL_ : `${URL_}?token=${encodeURIComponent(token)}`));
const post = (token: string, form?: Record<string, string>) => {
  const body = new URLSearchParams(form ?? {}).toString();
  return POST(
    new NextRequest(`${URL_}?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    }),
  );
};

beforeEach(() => jest.clearAllMocks());

describe('GET (the link in the email footer)', () => {
  it('shows a confirm button and writes nothing', async () => {
    findPing.mockResolvedValue({ home: { name: 'Maple <Grove> & Sons' }, contact: { optedIn: true } });
    const res = await get('tok 1');
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(html).toContain('data-testid="unsubscribe-confirm-page"');
    expect(html).toContain('<form method="post" action="/api/availability/ping/unsubscribe?token=tok%201">');
    expect(html).toContain('name="confirm" value="1"');
    expect(html).toContain('data-testid="unsubscribe-confirm"');
    expect(html).toContain('Maple &lt;Grove&gt; &amp; Sons');
    expect(html).not.toContain('<Grove>');
    expect(html).not.toContain('<script');
    // Read only: one lookup, no reply applied, no contact changed.
    expect(findPing).toHaveBeenCalledTimes(1);
    expect(applyPingReply).not.toHaveBeenCalled();
    expect(updateContact).not.toHaveBeenCalled();
  });

  it('opened ten times by a scanner, still nothing changes', async () => {
    findPing.mockResolvedValue({ home: { name: 'Maple Grove' }, contact: { optedIn: true } });
    for (let i = 0; i < 10; i++) expect((await get('tok')).status).toBe(200);
    expect(applyPingReply).not.toHaveBeenCalled();
    expect(updateContact).not.toHaveBeenCalled();
  });

  it('shows the current state when the contact is already opted out', async () => {
    findPing.mockResolvedValue({ home: { name: 'Maple Grove' }, contact: { optedIn: false } });
    const html = await (await get('tok')).text();
    expect(html).toContain('data-testid="unsubscribe-done"');
    expect(html).not.toContain('<form');
    expect(updateContact).not.toHaveBeenCalled();
  });

  it('refuses an unknown or missing token without a lookup for the missing one', async () => {
    findPing.mockResolvedValue(null);
    const unknown = await get('nope');
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain('data-testid="unsubscribe-invalid"');
    findPing.mockClear();
    expect((await get()).status).toBe(400);
    expect(findPing).not.toHaveBeenCalled();
  });
});

describe('POST', () => {
  it('the confirm button opts the contact out and shows the result page', async () => {
    applyPingReply.mockResolvedValue({ ok: true, kind: 'stop', facilityName: 'Maple Grove' });
    const res = await post('tok', { confirm: '1' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('data-testid="unsubscribe-done"');
    expect(applyPingReply).toHaveBeenCalledWith({ token: 'tok', raw: 'STOP', via: 'link' });
  });

  it("the mail client's one-click unsubscribe still works and answers JSON", async () => {
    applyPingReply.mockResolvedValue({ ok: true, kind: 'stop', facilityName: 'Maple Grove' });
    const res = await post('tok', { 'List-Unsubscribe': 'One-Click' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ ok: true });
    expect(applyPingReply).toHaveBeenCalledWith({ token: 'tok', raw: 'STOP', via: 'link' });
  });

  it('opts the contact out even when that ping was already answered or has expired', async () => {
    applyPingReply.mockResolvedValue({ ok: false, error: 'already_answered', facilityName: 'Maple Grove' });
    findPing.mockResolvedValue({ contactId: 'c1', home: { name: 'Maple Grove' } });
    const res = await post('tok', { confirm: '1' });
    expect(await res.text()).toContain('data-testid="unsubscribe-done"');
    expect(updateContact).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { optedIn: false, optedOutAt: expect.any(Date) } });
    // Repeating it is harmless.
    expect((await post('tok', { confirm: '1' })).status).toBe(200);
  });

  it('refuses a bad token in both forms', async () => {
    applyPingReply.mockResolvedValue({ ok: false, error: 'invalid' });
    const button = await post('nope', { confirm: '1' });
    expect(button.status).toBe(400);
    expect(await button.text()).toContain('data-testid="unsubscribe-invalid"');
    const oneClick = await post('nope');
    expect(oneClick.status).toBe(400);
    expect(await oneClick.json()).toEqual({ ok: false });
    expect(updateContact).not.toHaveBeenCalled();
  });
});
