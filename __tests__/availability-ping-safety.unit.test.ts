/**
 * Availability email safeguards:
 *  - a ping "reached the contact" only when the provider accepted it or confirmed delivery;
 *  - a failed, suppressed, bounced or skipped send never blocks the next run,
 *    never expires into a "no reply" and never puts a home on the call list;
 *  - a suppressed address is skipped before any ping row is written, and reported;
 *  - test-recipient mode: only allowlisted addresses on DEMO listings are read or
 *    emailed; real listings are not read, expired or changed; a typo sends to no one;
 *  - the provider's delivery / bounce reports land on the matching ping.
 */

jest.mock('@/lib/prisma', () => {
  const p: any = {
    availabilityContact: { findMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn(), update: jest.fn() },
    availabilityPing: { updateMany: jest.fn(), create: jest.fn(), update: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    assistedLivingHome: { update: jest.fn(), findUnique: jest.fn() },
    entityEvent: { create: jest.fn().mockResolvedValue({ id: 'evt' }), findMany: jest.fn().mockResolvedValue([]) },
    emailSuppression: { findMany: jest.fn() },
  };
  p.$transaction = jest.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(p) : Promise.all(arg as Promise<unknown>[])));
  return { prisma: p };
});
jest.mock('@/lib/sentry', () => ({ captureError: jest.fn() }));
jest.mock('@/lib/email', () => ({ sendAvailabilityPingEmail: jest.fn() }));

import { prisma } from '@/lib/prisma';
import { sendAvailabilityPingEmail } from '@/lib/email';
import {
  PING_REACHED_DELIVERIES,
  PING_TEST_MAX_RECIPIENTS,
  pingReachedContact,
  pingTestRecipients,
  renderPingEmail,
} from '@/lib/availability/ping';
import {
  adminPingRows,
  callListCsv,
  expireStalePings,
  findEligibleContacts,
  recordPingDeliveryEvent,
  runAvailabilityPing,
} from '@/lib/availability/ping-engine';

const contactFindMany = prisma.availabilityContact.findMany as jest.Mock;
const pingFindMany = prisma.availabilityPing.findMany as jest.Mock;
const pingUpdateMany = prisma.availabilityPing.updateMany as jest.Mock;
const pingCreate = prisma.availabilityPing.create as jest.Mock;
const pingUpdate = prisma.availabilityPing.update as jest.Mock;
const suppressionFindMany = prisma.emailSuppression.findMany as jest.Mock;
const sendEmail = sendAvailabilityPingEmail as jest.Mock;

const NOW = new Date('2027-01-11T14:00:00Z');
const DAY = 86_400_000;
const LIVE_ENV = { PING_ENABLED: '1', COMPANY_POSTAL_ADDRESS: '1 Main St, Canton, OH', NEXTAUTH_URL: 'http://localhost:3000' } as NodeJS.ProcessEnv;
const env = (extra: Record<string, string>) => ({ ...LIVE_ENV, ...extra }) as NodeJS.ProcessEnv;

function contact(over: Partial<{ id: string; homeId: string; email: string | null; preferredChannel: 'EMAIL' | 'SMS'; name: string; operatorEmail: string; optedInSource: string }> = {}) {
  const o = { id: 'c1', homeId: 'h1', email: 'admissions@home-one.test', preferredChannel: 'EMAIL' as const, name: 'Home One', operatorEmail: 'owner@home-one.test', optedInSource: 'operator_portal', ...over };
  return {
    id: o.id, homeId: o.homeId, name: 'Pat', email: o.email, mobile: null, preferredChannel: o.preferredChannel, optedInSource: o.optedInSource,
    home: { name: o.name, doNotCall: false, availabilityVerifiedAt: null, operator: { user: { email: o.operatorEmail } } },
    pings: [],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  suppressionFindMany.mockResolvedValue([]);
  pingUpdateMany.mockResolvedValue({ count: 0 });
  pingUpdate.mockResolvedValue({});
  pingCreate.mockImplementation(async ({ data }: { data: { homeId: string } }) => ({ id: `p-${data.homeId}` }));
  contactFindMany.mockResolvedValue([]);
});

describe('what counts as a ping that went out', () => {
  it('only provider-accepted and confirmed-delivered', () => {
    expect([...PING_REACHED_DELIVERIES]).toEqual(['sent', 'delivered']);
    for (const d of ['sent', 'delivered']) expect(pingReachedContact(d)).toBe(true);
    for (const d of ['failed', 'suppressed', 'bounced', 'skipped_no_resend', 'skipped_sms_stub', '', null, undefined]) expect(pingReachedContact(d)).toBe(false);
  });
});

describe('unsuccessful sends never block, expire or count as no reply', () => {
  it('the "one open ping at a time" check only looks at pings that went out', async () => {
    contactFindMany.mockResolvedValue([contact()]);
    await findEligibleContacts(NOW);
    expect(contactFindMany.mock.calls[0][0].select.pings).toEqual({
      where: { outcome: null, expiresAt: { gt: NOW }, delivery: { in: ['sent', 'delivered'] } },
      select: { id: true },
      take: 1,
    });
  });

  it('expiry only closes pings that went out', async () => {
    pingUpdateMany.mockResolvedValue({ count: 3 });
    expect(await expireStalePings(NOW)).toBe(3);
    expect(pingUpdateMany).toHaveBeenCalledWith({
      where: { outcome: null, expiresAt: { lt: NOW }, delivery: { in: ['sent', 'delivered'] } },
      data: { outcome: 'EXPIRED' },
    });
  });

  it.each([
    ['failed', { failed: 1, sent: 0, suppressed: 0, skippedNoResend: 0 }],
    ['suppressed', { failed: 0, sent: 0, suppressed: 1, skippedNoResend: 0 }],
    ['skipped_no_resend', { failed: 0, sent: 0, suppressed: 0, skippedNoResend: 1 }],
    ['sent', { failed: 0, sent: 1, suppressed: 0, skippedNoResend: 0 }],
  ])('a send that ends %s is recorded as exactly that', async (delivery, counts) => {
    contactFindMany.mockResolvedValue([contact()]);
    sendEmail.mockResolvedValue(delivery);
    const r = await runAvailabilityPing({ now: NOW, env: LIVE_ENV });
    expect(r).toMatchObject(counts);
    expect(pingUpdate).toHaveBeenCalledWith({ where: { id: 'p-h1' }, data: { delivery } });
    expect(r.pings).toEqual([{ pingId: 'p-h1', homeId: 'h1', channel: 'EMAIL', delivery }]);
  });

  it('a home whose last send failed is emailed again on the next run', async () => {
    // The database returns no blocking ping for it, because the query above filters on delivery.
    contactFindMany.mockResolvedValue([contact()]);
    sendEmail.mockResolvedValueOnce('failed').mockResolvedValueOnce('sent');
    const first = await runAvailabilityPing({ now: NOW, env: LIVE_ENV });
    const second = await runAvailabilityPing({ now: new Date(NOW.getTime() + DAY), env: LIVE_ENV });
    expect(first.failed).toBe(1);
    expect(second.sent).toBe(1);
    expect(second.skipped.outstanding_ping).toBe(0);
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('admin view: an undelivered ping shows as not sent and never reaches the call list', async () => {
    const ping = (over: Record<string, unknown>) => ({
      id: 'p1', channel: 'EMAIL', sentAt: new Date(NOW.getTime() - 12 * DAY), expiresAt: new Date(NOW.getTime() - 2 * DAY), delivery: 'sent',
      repliedAt: null, replyRaw: null, replyVia: null, parsedCount: null, outcome: null, ...over,
    });
    const row = (homeId: string, p: Record<string, unknown>) => ({
      id: `c-${homeId}`, homeId, name: 'Pat', email: `${homeId}@home.test`, mobile: null, preferredChannel: 'EMAIL', optedIn: true,
      optedInAt: NOW, optedInSource: 'admin_call', optedOutAt: null,
      home: { name: `Home ${homeId}`, doNotCall: false, availabilityCount: null, availabilityVerifiedAt: null, availabilitySource: null, address: { city: 'Euclid' }, operator: { user: { email: 'owner@home.test' } } },
      pings: [ping(p)],
    });
    contactFindMany.mockResolvedValue([
      row('reached-expired', { outcome: 'EXPIRED', delivery: 'sent' }),
      row('delivered-expired', { outcome: 'EXPIRED', delivery: 'delivered' }),
      row('failed-open', { outcome: null, delivery: 'failed' }),
      row('bounced-open', { outcome: null, delivery: 'bounced' }),
      row('suppressed-open', { outcome: null, delivery: 'suppressed' }),
      row('legacy-expired-never-sent', { outcome: 'EXPIRED', delivery: 'skipped_no_resend' }),
      row('awaiting', { outcome: null, delivery: 'sent', expiresAt: new Date(NOW.getTime() + 5 * DAY) }),
    ]);
    const rows = await adminPingRows(NOW);
    expect(rows.map((r) => [r.homeId, r.lastPing?.state, r.onCallList])).toEqual([
      ['reached-expired', 'expired', true],
      ['delivered-expired', 'expired', true],
      ['failed-open', 'not_sent', false],
      ['bounced-open', 'not_sent', false],
      ['suppressed-open', 'not_sent', false],
      ['legacy-expired-never-sent', 'expired', false],
      ['awaiting', 'sent', false],
    ]);
    const csv = callListCsv(rows);
    expect(csv).toContain('Home reached-expired');
    expect(csv).toContain('Home delivered-expired');
    for (const name of ['failed-open', 'bounced-open', 'suppressed-open', 'legacy-expired-never-sent', 'awaiting']) expect(csv).not.toContain(`Home ${name}`);
  });

  it('no ping row is written for a contact that cannot be emailed this run', async () => {
    contactFindMany.mockResolvedValue([contact({ id: 'sms', homeId: 'h2', preferredChannel: 'SMS', email: null })]);
    const sms = await runAvailabilityPing({ now: NOW, env: LIVE_ENV });
    expect(sms.skippedSms).toBe(1);
    contactFindMany.mockResolvedValue([contact()]);
    const noPostal = await runAvailabilityPing({ now: NOW, env: { PING_ENABLED: '1' } as NodeJS.ProcessEnv });
    expect(noPostal).toMatchObject({ noPostalAddress: true, failed: 1, sent: 0 });
    expect(pingCreate).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('suppressed addresses', () => {
  it('are skipped before a ping row exists, and the run says so', async () => {
    contactFindMany.mockResolvedValue([contact(), contact({ id: 'c2', homeId: 'h2', email: 'bounced@home-two.test', name: 'Home Two' })]);
    suppressionFindMany.mockResolvedValue([{ email: 'bounced@home-two.test', reason: 'bounce' }]);
    sendEmail.mockResolvedValue('sent');
    const { eligible, skipped } = await findEligibleContacts(NOW);
    expect(eligible.map((e) => e.homeId)).toEqual(['h1']);
    expect(skipped.suppressed).toBe(1);

    const r = await runAvailabilityPing({ now: NOW, env: LIVE_ENV });
    expect(r).toMatchObject({ eligible: 1, sent: 1, suppressed: 1 });
    expect(pingCreate).toHaveBeenCalledTimes(1);
    expect(pingCreate.mock.calls[0][0].data.homeId).toBe('h1');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].toEmail).toBe('admissions@home-one.test');
  });
});

describe('test-recipient mode: parsing', () => {
  it('is off when the setting is unset or blank', () => {
    expect(pingTestRecipients({} as NodeJS.ProcessEnv)).toBeNull();
    expect(pingTestRecipients({ PING_TEST_RECIPIENTS: '' } as NodeJS.ProcessEnv)).toBeNull();
    expect(pingTestRecipients({ PING_TEST_RECIPIENTS: '   ' } as NodeJS.ProcessEnv)).toBeNull();
  });

  it('is on with a clean, lowercased, de-duplicated list', () => {
    expect(pingTestRecipients({ PING_TEST_RECIPIENTS: ' Me@Example.test, me@example.test ; other@outlook.test\n' } as NodeJS.ProcessEnv)).toEqual(['me@example.test', 'other@outlook.test']);
    const many = Array.from({ length: 25 }, (_, i) => `t${i}@example.test`).join(',');
    expect(pingTestRecipients({ PING_TEST_RECIPIENTS: many } as NodeJS.ProcessEnv)).toHaveLength(PING_TEST_MAX_RECIPIENTS);
  });

  it('a value with no valid address is still ON, with nobody on the list', () => {
    expect(pingTestRecipients({ PING_TEST_RECIPIENTS: 'true' } as NodeJS.ProcessEnv)).toEqual([]);
    expect(pingTestRecipients({ PING_TEST_RECIPIENTS: 'me@example' } as NodeJS.ProcessEnv)).toEqual([]);
    expect(pingTestRecipients({ PING_TEST_RECIPIENTS: ',;' } as NodeJS.ProcessEnv)).toEqual([]);
  });
});

describe('test-recipient mode: the run', () => {
  const TEST_ENV = env({ PING_TEST_RECIPIENTS: 'me@example.test, me@outlook.test' });

  it('reads only allowlisted contacts of demo listings and never a real one', async () => {
    contactFindMany.mockResolvedValue([]);
    await runAvailabilityPing({ now: NOW, env: TEST_ENV });
    expect(contactFindMany).toHaveBeenCalledTimes(2);
    for (const call of contactFindMany.mock.calls) {
      expect(call[0].where.home).toEqual({ isDemo: true });
      expect(call[0].where.email).toEqual({ in: ['me@example.test', 'me@outlook.test'] });
    }
    // The eligibility read also requires an opt-in.
    expect(contactFindMany.mock.calls[1][0].where.optedIn).toBe(true);
  });

  it('does not expire the pings of real listings', async () => {
    await runAvailabilityPing({ now: NOW, env: TEST_ENV });
    expect(pingUpdateMany).not.toHaveBeenCalled();
  });

  it('emails the test contact with a marked subject, without the claimed-listing rule', async () => {
    const demo = contact({ id: 'd1', homeId: 'demo1', email: 'me@example.test', name: 'Demo Home', operatorEmail: 'directory-unclaimed@carelinkai.system' });
    contactFindMany
      .mockResolvedValueOnce([{ homeId: 'demo1', optedIn: true, home: { name: 'Demo Home' }, pings: [] }]) // state before the run
      .mockResolvedValueOnce([demo]);
    sendEmail.mockResolvedValue('sent');
    const r = await runAvailabilityPing({ now: NOW, env: TEST_ENV });
    expect(r.sent).toBe(1);
    expect(r.expired).toBe(0);
    expect(r.testMode).toEqual({ recipients: 2, homes: [{ homeId: 'demo1', facility: 'Demo Home', optedIn: true, lastPing: null }] });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ toEmail: 'me@example.test', facilityName: 'Demo Home', testMode: true });
    expect(pingCreate.mock.calls[0][0].data.homeId).toBe('demo1');
    expect(JSON.stringify(r)).not.toContain('@');
  });

  it('reports what happened to the previous test email before sending anything new', async () => {
    const sentAt = new Date(NOW.getTime() - DAY);
    contactFindMany
      .mockResolvedValueOnce([{ homeId: 'demo1', optedIn: false, home: { name: 'Demo Home' }, pings: [{ sentAt, delivery: 'delivered', outcome: 'STOP', replyVia: 'link', parsedCount: null }] }])
      .mockResolvedValueOnce([]);
    const r = await runAvailabilityPing({ now: NOW, env: TEST_ENV });
    expect(r.testMode?.homes[0]).toEqual({
      homeId: 'demo1', facility: 'Demo Home', optedIn: false,
      lastPing: { sentAt: sentAt.toISOString(), delivery: 'delivered', outcome: 'STOP', replyVia: 'link', parsedCount: null },
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never sends to an address off the list, even if the database returned one', async () => {
    contactFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([contact({ id: 'real', homeId: 'real1', email: 'admissions@real-home.test', name: 'Real Home' })]);
    sendEmail.mockResolvedValue('sent');
    const r = await runAvailabilityPing({ now: NOW, env: TEST_ENV });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(pingCreate).not.toHaveBeenCalled();
    expect(r.sent).toBe(0);
    expect(r.pings).toEqual([]);
  });

  it('a typo in the setting sends to no one and reads no contact', async () => {
    const r = await runAvailabilityPing({ now: NOW, env: env({ PING_TEST_RECIPIENTS: 'yes' }) });
    expect(r).toMatchObject({ disabled: false, eligible: 0, sent: 0, testMode: { recipients: 0, homes: [] } });
    expect(contactFindMany).not.toHaveBeenCalled();
    expect(pingUpdateMany).not.toHaveBeenCalled();
    expect(pingCreate).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('PING_ENABLED still gates everything: test list set, switch off → nothing', async () => {
    const r = await runAvailabilityPing({ now: NOW, env: { PING_TEST_RECIPIENTS: 'me@example.test', COMPANY_POSTAL_ADDRESS: '1 Main St' } as NodeJS.ProcessEnv });
    expect(r.disabled).toBe(true);
    expect(r.testMode).toBeUndefined();
    expect(contactFindMany).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('a live run (setting unset) carries no test marker', async () => {
    contactFindMany.mockResolvedValue([contact()]);
    sendEmail.mockResolvedValue('sent');
    const r = await runAvailabilityPing({ now: NOW, env: LIVE_ENV });
    expect(r.testMode).toBeUndefined();
    expect(sendEmail.mock.calls[0][0].testMode).toBe(false);
    expect(contactFindMany.mock.calls[0][0].where).toEqual({ optedIn: true, home: { status: 'ACTIVE', isDemo: false, doNotCall: false } });
  });

  it('the test email is marked in the subject and in both bodies; a live one is not', () => {
    const args = { facilityName: 'Demo Home', appUrl: 'https://getcarelinkai.com', token: 'tok', postalAddress: '1 Main St, Canton, OH' };
    const test = renderPingEmail({ ...args, testMode: true });
    expect(test.subject).toBe('[TEST] Open beds this week at Demo Home?');
    expect(test.text).toContain('TEST MESSAGE');
    expect(test.html).toContain('TEST MESSAGE');
    const live = renderPingEmail(args);
    expect(live.subject).toBe('Open beds this week at Demo Home?');
    expect(live.text).not.toContain('TEST');
    expect(live.html).not.toContain('TEST');
  });
});

describe('delivery reports from the email provider', () => {
  const candidates = [
    { id: 'p-new', contactId: 'c1', home: { name: 'Maple Grove' } },
    { id: 'p-old', contactId: 'c1', home: { name: 'Maple Grove' } },
    { id: 'p-other', contactId: 'c2', home: { name: 'Oak Hill' } },
  ];

  it('a delivery report upgrades the newest accepted ping for that address and subject', async () => {
    pingFindMany.mockResolvedValue(candidates);
    pingUpdateMany.mockResolvedValue({ count: 1 });
    const n = await recordPingDeliveryEvent({ recipients: [' Admissions@Maple.test '], subject: 'Open beds this week at Maple Grove?', kind: 'delivered', now: NOW });
    expect(n).toBe(1);
    const where = pingFindMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ channel: 'EMAIL', delivery: { in: ['sent'] }, contact: { email: { in: ['admissions@maple.test'] } } });
    expect(where.sentAt.gte.getTime()).toBe(NOW.getTime() - 10 * DAY);
    expect(pingUpdateMany).toHaveBeenCalledWith({ where: { id: { in: ['p-new'] } }, data: { delivery: 'delivered' } });
  });

  it('a bounce marks the ping bounced, also after a delivery report, and for a test email', async () => {
    pingFindMany.mockResolvedValue(candidates);
    pingUpdateMany.mockResolvedValue({ count: 1 });
    await recordPingDeliveryEvent({ recipients: ['admissions@maple.test'], subject: '[TEST] Open beds this week at Maple Grove?', kind: 'bounced', now: NOW });
    expect(pingFindMany.mock.calls[0][0].where.delivery).toEqual({ in: ['sent', 'delivered'] });
    expect(pingUpdateMany).toHaveBeenCalledWith({ where: { id: { in: ['p-new'] } }, data: { delivery: 'bounced' } });
  });

  it('ignores mail that is not an availability ping', async () => {
    pingFindMany.mockResolvedValue(candidates);
    expect(await recordPingDeliveryEvent({ recipients: ['admissions@maple.test'], subject: 'Your CareLinkAI listing was claimed', kind: 'bounced', now: NOW })).toBe(0);
    expect(await recordPingDeliveryEvent({ recipients: ['admissions@maple.test'], subject: null, kind: 'delivered', now: NOW })).toBe(0);
    expect(await recordPingDeliveryEvent({ recipients: [], subject: 'Open beds this week at Maple Grove?', kind: 'delivered', now: NOW })).toBe(0);
    expect(pingUpdateMany).not.toHaveBeenCalled();
  });
});
