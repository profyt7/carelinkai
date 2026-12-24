/**
 * Facility inventory report (scripts/report-facility-inventory.ts):
 *  - read-only: the loader calls findMany and nothing else;
 *  - the counts reconcile (all public listings vs. public listings with assisted living);
 *  - freshness: fresh through day 10, stale after, and an as-of date moves the line;
 *  - zero openings is "confirmed full", not "unknown";
 *  - weekly-email rules match the engine: an unclaimed listing needs phone consent;
 *    a suppressed address, an opt-out and a do-not-call home are never counted as reachable;
 *  - possible duplicates (one license twice, one name in one city);
 *  - call list: order, exclusions, next action, Excel-safe CSV;
 *  - nothing in the output carries an email address.
 */

jest.mock('@/lib/prisma', () => {
  const p: any = {
    availabilityContact: { findMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn(), update: jest.fn() },
    availabilityPing: { updateMany: jest.fn(), create: jest.fn(), update: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn() },
    assistedLivingHome: { update: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    emailSuppression: { findMany: jest.fn() },
    entityEvent: { create: jest.fn(), findMany: jest.fn() },
  };
  p.$transaction = jest.fn();
  return { prisma: p };
});
jest.mock('@/lib/sentry', () => ({ captureError: jest.fn() }));
jest.mock('@/lib/email', () => ({ sendAvailabilityPingEmail: jest.fn() }));

import { prisma } from '@/lib/prisma';
import { AVAILABILITY_FRESH_DAYS } from '@/lib/availability/availability';
import { PING_SKIP_IF_VERIFIED_DAYS } from '@/lib/availability/ping';
import { DIRECTORY_UNCLAIMED_EMAIL, findEligibleContacts } from '@/lib/availability/ping-engine';
import { publicListingsWhere } from '@/lib/directory/public-listings';
import {
  CALL_LIST_COLUMNS,
  INVENTORY_HOME_SELECT,
  availabilityState,
  buildCallList,
  buildInventoryReport,
  callListCsv,
  csvCell,
  displayPhone,
  findDuplicates,
  isPublicListing,
  loadInventory,
  priceState,
  renderSummaryText,
  weeklyEmailEligibility,
  type InventoryHomeRow,
} from '@/lib/availability/inventory-report';

const DAY = 86_400_000;
const NOW = new Date('2027-01-19T15:00:00Z');
const now = NOW.getTime();
const daysAgo = (n: number) => new Date(now - n * DAY);

type Contact = NonNullable<InventoryHomeRow['availabilityContact']>;
const contact = (over: Partial<Contact> = {}): Contact => ({
  name: 'Pat Admissions',
  email: 'pat@example-home.test',
  optedIn: true,
  optedInSource: 'operator_portal',
  optedOutAt: null,
  preferredChannel: 'EMAIL',
  pings: [],
  ...over,
});

let seq = 0;
const home = (over: Partial<InventoryHomeRow> = {}): InventoryHomeRow => {
  seq += 1;
  return {
    id: `home_${seq}`,
    name: `Home ${seq}`,
    status: 'ACTIVE',
    isDemo: false,
    careLevel: ['ASSISTED'],
    phone: '+12165550100',
    doNotCall: false,
    odhLicenseNumber: null,
    availabilityCount: null,
    availabilityVerifiedAt: null,
    startingPriceMonthly: null,
    priceRangeLow: null,
    priceSource: null,
    priceUpdatedAt: null,
    medicaidWaiverStatus: 'UNKNOWN',
    address: { city: 'Beachwood', zipCode: '44122' },
    operator: { user: { email: DIRECTORY_UNCLAIMED_EMAIL } },
    availabilityContact: null,
    ...over,
  };
};
const claimed = { user: { email: 'owner@example-home.test' } };

describe('read-only loader', () => {
  it('reads with findMany only and returns the suppression reasons for contact emails', async () => {
    const homes = [home({ availabilityContact: contact({ email: 'Bounced@Example-Home.test' }) }), home()];
    const db = {
      assistedLivingHome: { findMany: jest.fn().mockResolvedValue(homes) },
      emailSuppression: { findMany: jest.fn().mockResolvedValue([{ email: 'bounced@example-home.test', reason: 'bounce' }]) },
    };
    const data = await loadInventory(db as any);
    expect(Object.keys(db.assistedLivingHome)).toEqual(['findMany']);
    expect(Object.keys(db.emailSuppression)).toEqual(['findMany']);
    expect(db.assistedLivingHome.findMany).toHaveBeenCalledWith({ select: INVENTORY_HOME_SELECT, orderBy: { name: 'asc' } });
    expect(db.emailSuppression.findMany).toHaveBeenCalledWith({
      where: { email: { in: ['bounced@example-home.test'] } },
      select: { email: true, reason: true },
    });
    expect(data.homes).toHaveLength(2);
    expect(data.suppressions.get('bounced@example-home.test')).toBe('bounce');
  });

  it('skips the suppression read when no contact has an email', async () => {
    const db = {
      assistedLivingHome: { findMany: jest.fn().mockResolvedValue([home()]) },
      emailSuppression: { findMany: jest.fn() },
    };
    await loadInventory(db as any);
    expect(db.emailSuppression.findMany).not.toHaveBeenCalled();
  });

  it('never selects resident, family or credential fields', () => {
    const text = JSON.stringify(INVENTORY_HOME_SELECT);
    for (const banned of ['resident', 'inquir', 'password', 'token', 'secret', 'family', 'notes']) {
      expect(text.toLowerCase()).not.toContain(banned);
    }
  });
});

describe('which rows are public', () => {
  it('uses the same test as the public directory query', () => {
    const where = publicListingsWhere();
    expect(where.status).toBe('ACTIVE');
    expect(where.isDemo).toBe(false);
    expect(isPublicListing({ status: 'ACTIVE', isDemo: false })).toBe(true);
    expect(isPublicListing({ status: 'ACTIVE', isDemo: true })).toBe(false);
    for (const status of ['DRAFT', 'PENDING_REVIEW', 'SUSPENDED', 'INACTIVE']) {
      expect(isPublicListing({ status, isDemo: false })).toBe(false);
    }
  });

  it('reconciles the search-page count with the assisted-living count', () => {
    const homes = [
      home({ careLevel: ['ASSISTED'] }),
      home({ careLevel: ['ASSISTED', 'MEMORY_CARE'] }),
      home({ careLevel: ['MEMORY_CARE'] }),
      home({ careLevel: ['ASSISTED'], status: 'DRAFT' }),
      home({ careLevel: ['ASSISTED'], isDemo: true }),
    ];
    const s = buildInventoryReport({ homes, suppressions: new Map() }, { now: NOW }).summary;
    expect(s.totalFacilities).toBe(5);
    expect(s.publicFacilities).toBe(3);
    expect(s.notPublic).toBe(2);
    expect(s.demoFacilities).toBe(1);
    expect(s.byStatus).toEqual({ ACTIVE: 4, DRAFT: 1 });
    expect(s.publicByCareType).toEqual({ ASSISTED: 2, MEMORY_CARE: 2 });
  });
});

describe('availability freshness', () => {
  it('is fresh through the last day of the window and stale after it', () => {
    const edge = home({ availabilityCount: 3, availabilityVerifiedAt: daysAgo(AVAILABILITY_FRESH_DAYS) });
    const past = home({ availabilityCount: 3, availabilityVerifiedAt: new Date(now - AVAILABILITY_FRESH_DAYS * DAY - 1) });
    expect(availabilityState(edge, now)).toBe('confirmed_openings');
    expect(availabilityState(past, now)).toBe('stale');
    expect(availabilityState(home(), now)).toBe('never_confirmed');
  });

  it('an as-of date in the future expires a count that is fresh today', () => {
    const h = home({ availabilityCount: 2, availabilityVerifiedAt: daysAgo(2) });
    const today = buildInventoryReport({ homes: [h], suppressions: new Map() }, { now: NOW }).summary.availability;
    const later = buildInventoryReport({ homes: [h], suppressions: new Map() }, { now: new Date(now + 14 * DAY) }).summary.availability;
    expect(today.confirmed_openings).toBe(1);
    expect(today.confirmedOpenBeds).toBe(2);
    expect(later.confirmed_openings).toBe(0);
    expect(later.stale).toBe(1);
    expect(later.confirmedOpenBeds).toBe(0);
  });

  it('counts zero openings as confirmed full, apart from unknown and from openings', () => {
    const homes = [
      home({ availabilityCount: 0, availabilityVerifiedAt: daysAgo(1) }),
      home({ availabilityCount: 4, availabilityVerifiedAt: daysAgo(1) }),
      home({ availabilityCount: null, availabilityVerifiedAt: daysAgo(1) }),
      home({ availabilityCount: 0, availabilityVerifiedAt: daysAgo(30) }),
      home(),
    ];
    expect(availabilityState(homes[0] as InventoryHomeRow, now)).toBe('confirmed_full');
    const a = buildInventoryReport({ homes, suppressions: new Map() }, { now: NOW }).summary.availability;
    expect(a).toMatchObject({ fresh: 3, confirmed_openings: 1, confirmed_full: 1, confirmed_no_count: 1, stale: 1, never_confirmed: 1, confirmedOpenBeds: 4 });
    expect(a.newestConfirmation).toBe(daysAgo(1).toISOString());
  });
});

describe('starting price status', () => {
  it('separates a price the home stated from an estimate, a stale price and none', () => {
    expect(priceState(home({ startingPriceMonthly: 4500, priceSource: 'OPERATOR', priceUpdatedAt: daysAgo(5) }), now)).toBe('confirmed');
    expect(priceState(home({ startingPriceMonthly: 4500, priceSource: 'AI_CALL', priceUpdatedAt: daysAgo(5) }), now)).toBe('confirmed');
    expect(priceState(home({ startingPriceMonthly: 4500, priceSource: 'PUBLIC', priceUpdatedAt: daysAgo(5) }), now)).toBe('estimate');
    expect(priceState(home({ priceRangeLow: 3900, priceSource: 'DP_ESTIMATE', priceUpdatedAt: daysAgo(5) }), now)).toBe('estimate');
    expect(priceState(home({ startingPriceMonthly: 4500, priceSource: 'OPERATOR', priceUpdatedAt: daysAgo(400) }), now)).toBe('stale');
    expect(priceState(home(), now)).toBe('none');
  });
});

describe('weekly email: who would receive it', () => {
  it('an unclaimed listing is reachable only when consent was taken by phone', () => {
    const byPhone = home({ availabilityContact: contact({ optedInSource: 'admin_call' }) });
    const byPortal = home({ availabilityContact: contact({ optedInSource: 'operator_portal' }) });
    const claimedHome = home({ operator: claimed, availabilityContact: contact() });
    expect(weeklyEmailEligibility(byPhone, now)).toEqual({ eligible: true });
    expect(weeklyEmailEligibility(byPortal, now)).toEqual({ eligible: false, reason: 'unclaimed_without_phone_consent' });
    expect(weeklyEmailEligibility(claimedHome, now)).toEqual({ eligible: true });
  });

  it('names the reason for every home that would not be emailed', () => {
    const cases: Array<[InventoryHomeRow, string]> = [
      [home(), 'no_contact'],
      [home({ operator: claimed, availabilityContact: contact({ optedIn: false, optedOutAt: daysAgo(3) }) }), 'opted_out'],
      [home({ operator: claimed, status: 'DRAFT', availabilityContact: contact() }), 'not_public'],
      [home({ operator: claimed, isDemo: true, availabilityContact: contact() }), 'not_public'],
      [home({ operator: claimed, doNotCall: true, availabilityContact: contact() }), 'do_not_call'],
      [home({ operator: claimed, availabilityContact: contact({ pings: [{ outcome: null, expiresAt: new Date(now + DAY), delivery: 'sent' }] }) }), 'unanswered_email_open'],
      [home({ operator: claimed, availabilityContact: contact({ pings: [{ outcome: null, expiresAt: new Date(now + DAY), delivery: 'delivered' }] }) }), 'unanswered_email_open'],
      [home({ operator: claimed, availabilityVerifiedAt: daysAgo(PING_SKIP_IF_VERIFIED_DAYS - 1), availabilityContact: contact() }), 'confirmed_recently'],
      [home({ operator: claimed, availabilityContact: contact({ email: null }) }), 'no_email'],
      [home({ operator: claimed, availabilityContact: contact({ preferredChannel: 'SMS' }) }), 'text_message_preferred'],
    ];
    for (const [h, reason] of cases) expect(weeklyEmailEligibility(h, now)).toEqual({ eligible: false, reason });
    // An expired or answered ping does not block the next one.
    const done = home({ operator: claimed, availabilityContact: contact({ pings: [{ outcome: 'UPDATED', expiresAt: new Date(now + DAY), delivery: 'sent' }, { outcome: null, expiresAt: new Date(now - DAY), delivery: 'sent' }] }) });
    expect(weeklyEmailEligibility(done, now)).toEqual({ eligible: true });
  });

  it('an earlier email that never went out does not hold the next one back', () => {
    for (const delivery of ['failed', 'suppressed', 'bounced', 'skipped_no_resend', 'skipped_sms_stub', null]) {
      const h = home({ operator: claimed, availabilityContact: contact({ pings: [{ outcome: null, expiresAt: new Date(now + DAY), delivery }] }) });
      expect(weeklyEmailEligibility(h, now)).toEqual({ eligible: true });
    }
    const s = buildInventoryReport(
      { homes: [home({ operator: claimed, availabilityContact: contact({ pings: [{ outcome: null, expiresAt: new Date(now + DAY), delivery: 'failed' }] }) })], suppressions: new Map() },
      { now: NOW },
    ).summary;
    expect(s.weeklyEmail.wouldReceiveNow).toBe(1);
    expect(s.weeklyEmail.notReceiving.unanswered_email_open).toBe(0);
  });

  it('a suppressed address is not counted as reachable, whatever its case', () => {
    const h = home({ operator: claimed, availabilityContact: contact({ email: 'Pat@Example-Home.test' }) });
    const suppressions = new Map([['pat@example-home.test', 'bounce']]);
    expect(weeklyEmailEligibility(h, now, suppressions)).toEqual({ eligible: false, reason: 'email_suppressed' });
    const s = buildInventoryReport({ homes: [h, home({ operator: claimed, availabilityContact: contact({ email: 'ok@example-home.test' }) })], suppressions }, { now: NOW }).summary;
    expect(s.weeklyEmail.optedIn).toBe(2);
    expect(s.weeklyEmail.wouldReceiveNow).toBe(1);
    expect(s.weeklyEmail.notReceiving.email_suppressed).toBe(1);
    expect(s.outreachLimits.suppressedContactEmails).toBe(1);
  });

  it('agrees with the engine that picks the recipients', async () => {
    const rows = [
      home({ name: 'Claimed', operator: claimed, availabilityContact: contact() }),
      home({ name: 'Unclaimed portal', availabilityContact: contact() }),
      home({ name: 'Unclaimed phone', availabilityContact: contact({ optedInSource: 'admin_call' }) }),
      home({ name: 'Open ping', operator: claimed, availabilityContact: contact({ pings: [{ outcome: null, expiresAt: new Date(now + DAY), delivery: 'sent' }] }) }),
      home({ name: 'Recent', operator: claimed, availabilityVerifiedAt: daysAgo(1), availabilityContact: contact() }),
      home({ name: 'No email', operator: claimed, availabilityContact: contact({ email: null }) }),
    ];
    // The engine's own query already filters to opted-in contacts of live, non-demo, callable homes.
    (prisma.availabilityContact.findMany as jest.Mock).mockResolvedValue(
      rows.map((h) => {
        const c = h.availabilityContact as Contact;
        return {
          id: `c_${h.id}`,
          homeId: h.id,
          name: c.name,
          email: c.email,
          mobile: null,
          preferredChannel: c.preferredChannel,
          optedInSource: c.optedInSource,
          home: { name: h.name, doNotCall: h.doNotCall, availabilityVerifiedAt: h.availabilityVerifiedAt, operator: h.operator },
          pings: c.pings.filter((p) => p.outcome == null && p.expiresAt.getTime() > now && ['sent', 'delivered'].includes(p.delivery ?? '')).map((_, i) => ({ id: `p${i}` })),
        };
      }),
    );
    const engine = await findEligibleContacts(NOW);
    const engineIds = engine.eligible.map((e) => e.homeId).sort();
    const reportIds = rows.filter((h) => weeklyEmailEligibility(h, now).eligible).map((h) => h.id).sort();
    expect(reportIds).toEqual(engineIds);
    expect(engineIds).toHaveLength(2);
    expect(engine.skipped).toMatchObject({ unclaimed: 1, outstanding_ping: 1, recently_verified: 1, no_email: 1 });
  });
});

describe('possible duplicates', () => {
  it('groups one license on two rows and one name in one city, once each', () => {
    const a = home({ name: 'Rose Senior Living', odhLicenseNumber: '2896R', address: { city: 'Beachwood', zipCode: '44122' } });
    const b = home({ name: 'Rose Senior Living Beachwood', odhLicenseNumber: '2896r', address: { city: 'Beachwood', zipCode: '44122' } });
    const c = home({ name: 'The Woodlands of Shaker Hts.', address: { city: 'Shaker Hts', zipCode: '44120' } });
    const d = home({ name: 'the woodlands of shaker hts', address: { city: 'Shaker Heights', zipCode: '44120' } });
    const e = home({ name: 'Sunrise Assisted Living', address: { city: 'Parma', zipCode: '44129' } });
    const f = home({ name: 'Sunrise Assisted Living', address: { city: 'Westlake', zipCode: '44145' } });
    const g = home({ name: 'Twin', odhLicenseNumber: '1111R', address: { city: 'Euclid', zipCode: '44123' } });
    const h = home({ name: 'Twin', odhLicenseNumber: '1111R', address: { city: 'Euclid', zipCode: '44123' } });
    const groups = findDuplicates([a, b, c, d, e, f, g, h]);
    expect(groups.map((x) => [x.kind, x.homes.map((y) => y.id)])).toEqual([
      ['license', [g.id, h.id]],
      ['license', [a.id, b.id]],
      ['name_and_city', [c.id, d.id]],
    ]);
    const s = buildInventoryReport({ homes: [a, b, c, d, e, f, g, h], suppressions: new Map() }, { now: NOW }).summary;
    expect(s.possibleDuplicateGroups).toBe(3);
  });
});

describe('call list', () => {
  const expired = home({ name: 'Expired Openings', availabilityCount: 3, availabilityVerifiedAt: daysAgo(40) });
  const optedInStale = home({ name: 'Opted In Stale', operator: claimed, availabilityCount: 0, availabilityVerifiedAt: daysAgo(40), availabilityContact: contact() });
  const memory = home({ name: 'Memory Care Home', careLevel: ['ASSISTED', 'MEMORY_CARE'] });
  const waiver = home({ name: 'Waiver Home', medicaidWaiverStatus: 'ACCEPTING_NEW' });
  const plain = home({ name: 'Plain Home', phone: null });
  const freshNoPrice = home({ name: 'Fresh No Price', availabilityCount: 1, availabilityVerifiedAt: daysAgo(1) });
  const done = home({
    name: 'All Current',
    operator: claimed,
    availabilityCount: 2,
    availabilityVerifiedAt: daysAgo(1),
    startingPriceMonthly: 4500,
    priceSource: 'OPERATOR',
    priceUpdatedAt: daysAgo(1),
    medicaidWaiverStatus: 'NOT_ON_LIST',
    availabilityContact: contact(),
  });
  const noCall = home({ name: 'Do Not Call Home', doNotCall: true, availabilityCount: 5, availabilityVerifiedAt: daysAgo(40) });
  const draft = home({ name: 'Draft Home', status: 'DRAFT' });
  const demo = home({ name: 'Demo Home', isDemo: true });
  const optedOut = home({ name: 'Opted Out Home', availabilityContact: contact({ optedIn: false, optedOutAt: daysAgo(9) }) });
  const bounced = home({ name: 'Bounced Home', availabilityContact: contact({ optedInSource: 'admin_call', email: 'gone@example-home.test' }) });
  const all = [done, plain, waiver, memory, optedInStale, expired, freshNoPrice, noCall, draft, demo, optedOut, bounced];
  const suppressions = new Map([['gone@example-home.test', 'bounce']]);
  const rows = buildCallList(all, now, suppressions);
  const byName = (n: string) => rows.find((r) => r.facility === n);

  it('leaves out do-not-call, demo and non-live homes', () => {
    const names = rows.map((r) => r.facility);
    expect(names).not.toContain('Do Not Call Home');
    expect(names).not.toContain('Draft Home');
    expect(names).not.toContain('Demo Home');
    expect(rows).toHaveLength(9);
    const s = buildInventoryReport({ homes: all, suppressions }, { now: NOW }).summary;
    expect(s.outreachLimits.doNotCall).toBe(1);
  });

  it('orders by priority: expired openings, opted-in and stale, memory care, waiver, missing, current', () => {
    expect(byName('Expired Openings')?.priority).toBe(1);
    expect(byName('Opted In Stale')?.priority).toBe(2);
    expect(byName('Bounced Home')?.priority).toBe(2);
    expect(byName('Memory Care Home')?.priority).toBe(3);
    expect(byName('Waiver Home')?.priority).toBe(4);
    expect(byName('Plain Home')?.priority).toBe(5);
    expect(byName('Opted Out Home')?.priority).toBe(5);
    expect(byName('Fresh No Price')?.priority).toBe(5);
    expect(byName('All Current')?.priority).toBe(6);
    expect(rows.map((r) => r.priority)).toEqual([...rows.map((r) => r.priority)].sort((a, b) => a - b));
    expect(rows[0]?.facility).toBe('Expired Openings');
    expect(rows[rows.length - 1]?.facility).toBe('All Current');
  });

  it('writes a next action that fits the home', () => {
    expect(byName('Expired Openings')?.nextAction).toContain(`Reconfirm openings (last count 3 on ${daysAgo(40).toISOString().slice(0, 10)})`);
    expect(byName('Expired Openings')?.nextAction).toContain('ask for the weekly email');
    expect(byName('Plain Home')?.nextAction).toMatch(/^No phone on file: look up the number first; first call: confirm openings/);
    expect(byName('Fresh No Price')?.nextAction).toMatch(/^Ask for the starting monthly price/);
    expect(byName('All Current')?.nextAction).toBe(`No call needed: confirmed until ${new Date(daysAgo(1).getTime() + AVAILABILITY_FRESH_DAYS * DAY).toISOString().slice(0, 10)}`);
    expect(byName('Opted Out Home')?.nextAction).toContain('do not ask about the weekly email again (opted out)');
    expect(byName('Opted Out Home')?.nextAction).not.toContain('; ask for the weekly email');
    expect(byName('Bounced Home')?.nextAction).toContain('the email on file does not work: ask for a current one');
    expect(byName('Bounced Home')?.weeklyEmailStatus).toBe('email_suppressed');
    expect(byName('Opted In Stale')?.weeklyEmailStatus).toBe('will_receive');
    expect(byName('Opted In Stale')?.weeklyEmailConsent).toBe('opted_in');
    expect(byName('Bounced Home')?.weeklyEmailConsent).toBe('opted_in_by_phone');
    expect(byName('Opted In Stale')?.claimStatus).toBe('claimed');
    expect(byName('Plain Home')?.claimStatus).toBe('unclaimed');
  });

  it('narrows by county and by city without changing the summary', () => {
    const lake = home({ name: 'Mentor Home', address: { city: 'Mentor', zipCode: '44060' } });
    const withLake = [...all, lake];
    expect(buildCallList(withLake, now, suppressions, { counties: ['lake'] }).map((r) => r.facility)).toEqual(['Mentor Home']);
    expect(buildCallList(withLake, now, suppressions, { cities: ['mentor', 'Shaker Hts'] }).map((r) => r.facility)).toEqual(['Mentor Home']);
    const full = buildInventoryReport({ homes: withLake, suppressions }, { now: NOW });
    const narrowed = buildInventoryReport({ homes: withLake, suppressions }, { now: NOW, counties: ['Lake'] });
    expect(narrowed.callList).toHaveLength(1);
    expect(narrowed.summary).toEqual(full.summary);
    expect(full.geography.byCounty.map((g) => [g.area, g.homes])).toEqual([['Cuyahoga', 10], ['Lake', 1]]);
    expect(full.geography.byZip.find((g) => g.area === '44060')?.homes).toBe(1);
    expect(full.geography.byCity.find((g) => g.area === 'Beachwood')).toMatchObject({ homes: 10, memoryCare: 1, confirmedOpenings: 2, confirmedOpenBeds: 3, stale: 3 });
  });

  it('exports a CSV that Excel opens safely', () => {
    expect(csvCell('Plain')).toBe('Plain');
    expect(csvCell('Smith, Jones & Co')).toBe('"Smith, Jones & Co"');
    expect(csvCell('The "Best" Home')).toBe('"The ""Best"" Home"');
    expect(csvCell('=HYPERLINK("http://x")')).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(csvCell('+12165550100')).toBe("'+12165550100");
    expect(csvCell('@home')).toBe("'@home");
    expect(csvCell(3)).toBe('3');
    expect(displayPhone('+12165550100')).toBe('(216) 555-0100');
    expect(displayPhone('216.555.0100')).toBe('(216) 555-0100');
    expect(displayPhone('1-216-555-0100')).toBe('(216) 555-0100');
    expect(displayPhone('216-555-0100 ext. 4')).toBe('216-555-0100 ext. 4');
    expect(displayPhone('555-0100')).toBe('555-0100');
    expect(displayPhone(null)).toBe('');
    const csv = callListCsv(rows);
    expect(csv).toContain('(216) 555-0100');
    expect(csv).not.toContain("'+1216");
    const lines = csv.trimEnd().split('\n');
    expect(lines[0]).toBe(CALL_LIST_COLUMNS.join(','));
    expect(lines).toHaveLength(rows.length + 1);
    expect(lines[1]).toContain('Expired Openings');
  });

  it('puts no email address anywhere in the output', () => {
    const report = buildInventoryReport({ homes: all, suppressions }, { now: NOW, generatedAt: NOW });
    for (const text of [JSON.stringify(report), callListCsv(report.callList), renderSummaryText(report)]) {
      expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    }
    expect(JSON.stringify(report)).toContain('Pat Admissions');
  });

  it('prints a summary with the counts that reconcile the public pages', () => {
    const report = buildInventoryReport({ homes: all, suppressions }, { now: NOW, generatedAt: NOW });
    const text = renderSummaryText(report);
    expect(text).toContain('CareLinkAI facility inventory (read-only)');
    expect(text).toMatch(/Facilities in the database\s+12/);
    expect(text).toMatch(/Public listings \(live, not demo\)\s+10/);
    expect(text).toMatch(/public with Assisted living\s+10/);
    expect(text).toMatch(/public with Memory care\s+1/);
    expect(text).toMatch(/confirmed openings\s+2/);
    expect(text).toMatch(/Do-not-call \(left off the call list\)\s+1/);
    expect(text).toMatch(/Homes on the list\s+9/);
    expect(report.generatedAt).toBe(NOW.toISOString());
  });
});
