/**
 * Facility inventory report: what the directory holds, how much of it is
 * usable today, and who to call next. READ-ONLY.
 *
 * Run with `npx tsx scripts/report-facility-inventory.ts` (see that file for flags).
 *
 * Everything here is either a pure function over rows, or `loadInventory`, whose
 * `db` parameter exposes `findMany` and nothing else, so this module cannot
 * write, send or schedule anything.
 *
 * The rules are the application's own, imported rather than restated:
 *   - "public listing"   = status ACTIVE and not a demo row (publicListingsWhere);
 *   - "fresh"            = isAvailabilityFresh (AVAILABILITY_FRESH_DAYS);
 *   - "claimed"          = isClaimedOperatorEmail (the directory sentinel is unclaimed);
 *   - weekly-email rules = the checks in findEligibleContacts / runAvailabilityPing,
 *     in the same order, plus the suppression list guardedResendSend applies.
 *     An earlier email only counts as "still unanswered" if it actually went out
 *     (delivery sent / delivered): a failed, suppressed or skipped send never
 *     holds the next one back.
 *
 * Output holds business facts only: no resident or family data, no login
 * emails, no contact email addresses (only whether one is on file).
 */

import { AVAILABILITY_FRESH_DAYS, isAvailabilityFresh } from '@/lib/availability/availability';
import { PING_SKIP_IF_VERIFIED_DAYS } from '@/lib/availability/ping';
import { isClaimedOperatorEmail } from '@/lib/availability/ping-engine';
import { cityKey, countyForCity } from '@/lib/medicaid/ne-ohio-counties';
import { isPricingFresh } from '@/lib/pricing/pricing';
import type { prisma } from '@/lib/prisma';

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/** One home as the report reads it. Enum columns are plain strings here so the rules stay unit-testable. */
export type InventoryHomeRow = {
  id: string;
  name: string;
  status: string;
  isDemo: boolean;
  careLevel: string[];
  phone: string | null;
  doNotCall: boolean;
  odhLicenseNumber: string | null;
  availabilityCount: number | null;
  availabilityVerifiedAt: Date | null;
  startingPriceMonthly: number | null;
  priceRangeLow: number | null;
  priceSource: string | null;
  priceUpdatedAt: Date | null;
  medicaidWaiverStatus: string;
  address: { city: string; zipCode: string } | null;
  /** Login email of the owning operator. Used for the claimed check only; never output. */
  operator: { user: { email: string } | null } | null;
  availabilityContact: {
    name: string;
    /** Used for the on-file and suppression checks only; never output. */
    email: string | null;
    optedIn: boolean;
    optedInSource: string | null;
    optedOutAt: Date | null;
    preferredChannel: string;
    /** Most recent pings, newest first. */
    pings: Array<{ outcome: string | null; expiresAt: Date; delivery: string | null }>;
  } | null;
};

export const INVENTORY_HOME_SELECT = {
  id: true,
  name: true,
  status: true,
  isDemo: true,
  careLevel: true,
  phone: true,
  doNotCall: true,
  odhLicenseNumber: true,
  availabilityCount: true,
  availabilityVerifiedAt: true,
  startingPriceMonthly: true,
  priceRangeLow: true,
  priceSource: true,
  priceUpdatedAt: true,
  medicaidWaiverStatus: true,
  address: { select: { city: true, zipCode: true } },
  operator: { select: { user: { select: { email: true } } } },
  availabilityContact: {
    select: {
      name: true,
      email: true,
      optedIn: true,
      optedInSource: true,
      optedOutAt: true,
      preferredChannel: true,
      pings: { orderBy: { sentAt: 'desc' as const }, take: 5, select: { outcome: true, expiresAt: true, delivery: true } },
    },
  },
} as const;

/** The only database surface this module can touch: two `findMany` readers. */
export type InventoryReadDb = {
  assistedLivingHome: { findMany: (typeof prisma)['assistedLivingHome']['findMany'] };
  emailSuppression: { findMany: (typeof prisma)['emailSuppression']['findMany'] };
};

export type InventoryData = {
  homes: InventoryHomeRow[];
  /** Lowercased contact email -> suppression reason. */
  suppressions: Map<string, string>;
};

/** Two reads: every home with its contact, then the suppression rows for those contacts' emails. */
export async function loadInventory(db: InventoryReadDb): Promise<InventoryData> {
  const homes: InventoryHomeRow[] = await db.assistedLivingHome.findMany({
    select: INVENTORY_HOME_SELECT,
    orderBy: { name: 'asc' },
  });
  const emails = Array.from(
    new Set(homes.map((h) => (h.availabilityContact?.email ?? '').trim().toLowerCase()).filter(Boolean)),
  );
  const rows = emails.length
    ? await db.emailSuppression.findMany({ where: { email: { in: emails } }, select: { email: true, reason: true } })
    : [];
  const suppressions = new Map<string, string>();
  for (const r of rows) suppressions.set(r.email.toLowerCase(), r.reason || 'suppressed');
  return { homes, suppressions };
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** Same test the public directory applies (publicListingsWhere): live and not a demo row. */
export function isPublicListing(h: Pick<InventoryHomeRow, 'status' | 'isDemo'>): boolean {
  return h.status === 'ACTIVE' && !h.isDemo;
}

export function isClaimed(h: Pick<InventoryHomeRow, 'operator'>): boolean {
  return isClaimedOperatorEmail(h.operator?.user?.email ?? null);
}

export type AvailabilityState =
  | 'confirmed_openings' // fresh, count > 0
  | 'confirmed_full' // fresh, count = 0
  | 'confirmed_no_count' // fresh, confirmed without a number
  | 'stale' // confirmed once, now past the fresh window
  | 'never_confirmed';

export function availabilityState(
  h: Pick<InventoryHomeRow, 'availabilityCount' | 'availabilityVerifiedAt'>,
  now: number,
): AvailabilityState {
  if (!h.availabilityVerifiedAt) return 'never_confirmed';
  if (!isAvailabilityFresh(h.availabilityVerifiedAt, now)) return 'stale';
  if (h.availabilityCount == null) return 'confirmed_no_count';
  return h.availabilityCount > 0 ? 'confirmed_openings' : 'confirmed_full';
}

export type PriceState =
  | 'confirmed' // the home stated it (operator or phone call) and it is within the pricing window
  | 'estimate' // a public page, a planner estimate or a family average, within the window
  | 'stale'
  | 'none';

const HOME_STATED_PRICE_SOURCES = new Set(['OPERATOR', 'AI_CALL']);

export function priceState(
  h: Pick<InventoryHomeRow, 'startingPriceMonthly' | 'priceRangeLow' | 'priceSource' | 'priceUpdatedAt'>,
  now: number,
): PriceState {
  if (h.startingPriceMonthly == null && h.priceRangeLow == null) return 'none';
  if (!isPricingFresh(h.priceUpdatedAt, now)) return 'stale';
  return h.priceSource && HOME_STATED_PRICE_SOURCES.has(h.priceSource) ? 'confirmed' : 'estimate';
}

export type EmailExclusion =
  | 'no_contact'
  | 'opted_out'
  | 'not_public'
  | 'do_not_call'
  | 'unclaimed_without_phone_consent'
  | 'unanswered_email_open'
  | 'confirmed_recently'
  | 'no_email'
  | 'text_message_preferred'
  | 'email_suppressed';

export const EMAIL_EXCLUSIONS: readonly EmailExclusion[] = [
  'no_contact',
  'opted_out',
  'not_public',
  'do_not_call',
  'unclaimed_without_phone_consent',
  'unanswered_email_open',
  'confirmed_recently',
  'no_email',
  'text_message_preferred',
  'email_suppressed',
];

export type EmailEligibility = { eligible: true } | { eligible: false; reason: EmailExclusion };

/**
 * Delivery values that mean an email left for the contact: accepted by the
 * provider, or confirmed delivered. Same list as PING_REACHED_DELIVERIES in the
 * ping helpers (import it from there once both changes are on main).
 */
const EMAIL_WENT_OUT: readonly string[] = ['sent', 'delivered'];

/**
 * Would the weekly one-tap email reach this home if a run started at `now`?
 * The checks and their order follow findEligibleContacts and runAvailabilityPing;
 * the last one is the suppression list every marketing send is filtered through.
 */
export function weeklyEmailEligibility(
  h: Pick<InventoryHomeRow, 'status' | 'isDemo' | 'doNotCall' | 'operator' | 'availabilityVerifiedAt' | 'availabilityContact'>,
  now: number,
  suppressions: ReadonlyMap<string, string> = new Map(),
): EmailEligibility {
  const c = h.availabilityContact;
  if (!c) return { eligible: false, reason: 'no_contact' };
  if (!c.optedIn) return { eligible: false, reason: 'opted_out' };
  if (!isPublicListing(h)) return { eligible: false, reason: 'not_public' };
  if (h.doNotCall) return { eligible: false, reason: 'do_not_call' };
  if (!isClaimed(h) && c.optedInSource !== 'admin_call') return { eligible: false, reason: 'unclaimed_without_phone_consent' };
  if (c.pings.some((p) => p.outcome == null && p.expiresAt.getTime() > now && EMAIL_WENT_OUT.includes(p.delivery ?? ''))) {
    return { eligible: false, reason: 'unanswered_email_open' };
  }
  const verified = h.availabilityVerifiedAt ? h.availabilityVerifiedAt.getTime() : 0;
  if (verified > now - PING_SKIP_IF_VERIFIED_DAYS * DAY_MS) return { eligible: false, reason: 'confirmed_recently' };
  if (c.preferredChannel === 'EMAIL' && !c.email) return { eligible: false, reason: 'no_email' };
  if (c.preferredChannel === 'SMS') return { eligible: false, reason: 'text_message_preferred' };
  if (suppressions.has((c.email ?? '').trim().toLowerCase())) return { eligible: false, reason: 'email_suppressed' };
  return { eligible: true };
}

export type ConsentStatus = 'opted_in' | 'opted_in_by_phone' | 'opted_out' | 'not_asked';

export function consentStatus(h: Pick<InventoryHomeRow, 'availabilityContact'>): ConsentStatus {
  const c = h.availabilityContact;
  if (!c) return 'not_asked';
  if (c.optedIn) return c.optedInSource === 'admin_call' ? 'opted_in_by_phone' : 'opted_in';
  return c.optedOutAt ? 'opted_out' : 'not_asked';
}

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------

export type DuplicateGroup = {
  kind: 'license' | 'name_and_city';
  key: string;
  homes: Array<{ id: string; name: string; city: string | null; status: string }>;
};

function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '');
}

/** Rows that look like the same facility: one ODH license on two rows, or one name in one city. */
export function findDuplicates(homes: readonly InventoryHomeRow[]): DuplicateGroup[] {
  const groups = new Map<string, DuplicateGroup>();
  const add = (kind: DuplicateGroup['kind'], key: string, h: InventoryHomeRow) => {
    const id = `${kind}:${key}`;
    const g = groups.get(id) ?? { kind, key, homes: [] };
    g.homes.push({ id: h.id, name: h.name, city: h.address?.city ?? null, status: h.status });
    groups.set(id, g);
  };
  for (const h of homes) {
    const lic = (h.odhLicenseNumber ?? '').trim().toUpperCase();
    if (lic) add('license', lic, h);
    const nk = nameKey(h.name);
    const ck = cityKey(h.address?.city);
    if (nk && ck) add('name_and_city', `${nk}|${ck}`, h);
  }
  const out = [...groups.values()].filter((g) => g.homes.length > 1);
  // A pair already reported by license is not repeated under name + city.
  const byLicense = new Set(out.filter((g) => g.kind === 'license').map((g) => g.homes.map((x) => x.id).sort().join(',')));
  return out
    .filter((g) => g.kind === 'license' || !byLicense.has(g.homes.map((x) => x.id).sort().join(',')))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.key.localeCompare(b.key));
}

// ---------------------------------------------------------------------------
// Call list
// ---------------------------------------------------------------------------

export const CARE_TYPE_LABEL: Record<string, string> = {
  INDEPENDENT: 'Independent living',
  ASSISTED: 'Assisted living',
  MEMORY_CARE: 'Memory care',
  SKILLED_NURSING: 'Skilled nursing',
};

export const CALL_PRIORITY_LABEL: Record<number, string> = {
  1: 'Had openings, confirmation expired',
  2: 'Gets the weekly email, information out of date',
  3: 'Memory care, not confirmed',
  4: 'Accepting new waiver residents, not confirmed',
  5: 'Availability or price missing',
  6: 'Confirmed recently',
};

export type CallListRow = {
  priority: number;
  priorityLabel: string;
  homeId: string;
  facility: string;
  phone: string;
  city: string;
  county: string;
  zip: string;
  careTypes: string;
  availabilityStatus: AvailabilityState;
  lastAvailabilityConfirmed: string;
  lastOpeningCount: string;
  priceStatus: PriceState;
  startingPriceMonthly: string;
  lastPriceUpdate: string;
  waiverStatus: string;
  claimStatus: 'claimed' | 'unclaimed';
  weeklyEmailConsent: ConsentStatus;
  weeklyEmailStatus: 'will_receive' | EmailExclusion;
  contactName: string;
  nextAction: string;
};

export const CALL_LIST_COLUMNS: ReadonlyArray<keyof CallListRow> = [
  'priority',
  'priorityLabel',
  'facility',
  'phone',
  'city',
  'county',
  'zip',
  'careTypes',
  'availabilityStatus',
  'lastAvailabilityConfirmed',
  'lastOpeningCount',
  'priceStatus',
  'startingPriceMonthly',
  'lastPriceUpdate',
  'waiverStatus',
  'claimStatus',
  'weeklyEmailConsent',
  'weeklyEmailStatus',
  'contactName',
  'nextAction',
  'homeId',
];

const ymd = (d: Date | null | undefined): string => (d ? d.toISOString().slice(0, 10) : '');

/** A US number as people dial it, "(216) 555-0100"; anything else is returned as stored. */
export function displayPhone(phone: string | null | undefined): string {
  const raw = (phone ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (ten.length !== 10 || /[a-z]/i.test(raw)) return raw;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

function callPriority(h: InventoryHomeRow, av: AvailabilityState, price: PriceState): number {
  const fresh = av !== 'stale' && av !== 'never_confirmed';
  if (av === 'stale' && (h.availabilityCount ?? 0) > 0) return 1;
  if (!fresh && h.availabilityContact?.optedIn) return 2;
  if (!fresh && h.careLevel.includes('MEMORY_CARE')) return 3;
  if (!fresh && h.medicaidWaiverStatus === 'ACCEPTING_NEW') return 4;
  if (!fresh || price === 'none' || price === 'stale') return 5;
  return 6;
}

function nextAction(h: InventoryHomeRow, av: AvailabilityState, price: PriceState, email: EmailEligibility, suppressionReason: string | null): string {
  const steps: string[] = [];
  if (!h.phone) steps.push('no phone on file: look up the number first');
  if (av === 'never_confirmed') steps.push('first call: confirm openings');
  else if (av === 'stale') {
    const last = h.availabilityCount == null ? '' : ` (last count ${h.availabilityCount} on ${ymd(h.availabilityVerifiedAt)})`;
    steps.push(`reconfirm openings${last}`);
  } else if (av === 'confirmed_no_count') steps.push('ask for the number of openings');
  if (price === 'none') steps.push('ask for the starting monthly price');
  else if (price === 'stale') steps.push('reconfirm the starting price');
  else if (price === 'estimate') steps.push('confirm the starting price with the home');
  if (h.medicaidWaiverStatus === 'UNKNOWN') steps.push('ask about the Medicaid waiver');

  const consent = consentStatus(h);
  if (consent === 'opted_out') steps.push('do not ask about the weekly email again (opted out)');
  else if (suppressionReason === 'unsubscribe' || suppressionReason === 'complaint') steps.push('do not ask about the weekly email again (unsubscribed)');
  else if (suppressionReason) steps.push('the email on file does not work: ask for a current one');
  else if (consent === 'not_asked') steps.push('ask for the weekly email');
  else if (!email.eligible && email.reason === 'no_email') steps.push('ask for an email address for the weekly email');

  if (steps.length === 0) {
    const until = h.availabilityVerifiedAt ? ymd(new Date(h.availabilityVerifiedAt.getTime() + AVAILABILITY_FRESH_DAYS * DAY_MS)) : '';
    return `No call needed: confirmed until ${until}`;
  }
  const text = steps.join('; ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function callListRow(h: InventoryHomeRow, now: number, suppressions: ReadonlyMap<string, string>): CallListRow {
  const av = availabilityState(h, now);
  const price = priceState(h, now);
  const email = weeklyEmailEligibility(h, now, suppressions);
  const suppressionReason = suppressions.get((h.availabilityContact?.email ?? '').trim().toLowerCase()) ?? null;
  const priority = callPriority(h, av, price);
  return {
    priority,
    priorityLabel: CALL_PRIORITY_LABEL[priority] ?? '',
    homeId: h.id,
    facility: h.name,
    phone: displayPhone(h.phone),
    city: h.address?.city ?? '',
    county: countyForCity(h.address?.city) ?? '',
    zip: h.address?.zipCode ?? '',
    careTypes: h.careLevel.map((c) => CARE_TYPE_LABEL[c] ?? c).join(', '),
    availabilityStatus: av,
    lastAvailabilityConfirmed: ymd(h.availabilityVerifiedAt),
    lastOpeningCount: h.availabilityCount == null ? '' : String(h.availabilityCount),
    priceStatus: price,
    startingPriceMonthly: h.startingPriceMonthly == null ? '' : String(h.startingPriceMonthly),
    lastPriceUpdate: ymd(h.priceUpdatedAt),
    waiverStatus: h.medicaidWaiverStatus,
    claimStatus: isClaimed(h) ? 'claimed' : 'unclaimed',
    weeklyEmailConsent: consentStatus(h),
    weeklyEmailStatus: email.eligible ? 'will_receive' : email.reason,
    contactName: h.availabilityContact?.name ?? '',
    nextAction: nextAction(h, av, price, email, suppressionReason),
  };
}

/**
 * Public listings Anita may call, most useful first. Homes flagged do-not-call
 * are left out entirely; so are demo rows and anything not live.
 */
export function buildCallList(
  homes: readonly InventoryHomeRow[],
  now: number,
  suppressions: ReadonlyMap<string, string> = new Map(),
  filter: { counties?: readonly string[]; cities?: readonly string[] } = {},
): CallListRow[] {
  const counties = new Set((filter.counties ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean));
  const cities = new Set((filter.cities ?? []).map((c) => cityKey(c)).filter(Boolean));
  return homes
    .filter((h) => isPublicListing(h) && !h.doNotCall)
    .map((h) => callListRow(h, now, suppressions))
    .filter((r) => (counties.size === 0 || counties.has(r.county.toLowerCase())) && (cities.size === 0 || cities.has(cityKey(r.city))))
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        a.county.localeCompare(b.county) ||
        a.city.localeCompare(b.city) ||
        a.facility.localeCompare(b.facility),
    );
}

/** One CSV cell. A value Excel would run as a formula gets a leading apostrophe. */
export function csvCell(v: string | number): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function callListCsv(rows: readonly CallListRow[]): string {
  const lines = rows.map((r) => CALL_LIST_COLUMNS.map((c) => csvCell(r[c])).join(','));
  return [CALL_LIST_COLUMNS.join(','), ...lines].join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export type GeoRow = {
  area: string;
  county: string;
  homes: number;
  assistedLiving: number;
  memoryCare: number;
  confirmedOpenings: number;
  confirmedFull: number;
  stale: number;
  neverConfirmed: number;
  confirmedOpenBeds: number;
  weeklyEmailOptIns: number;
};

export type InventoryReport = {
  generatedAt: string;
  asOf: string;
  availabilityFreshDays: number;
  summary: {
    totalFacilities: number;
    byStatus: Record<string, number>;
    demoFacilities: number;
    /** Live and not demo: what the public search page lists. */
    publicFacilities: number;
    notPublic: number;
    /** Public listings by care type. A home with two care types is counted in both. */
    publicByCareType: Record<string, number>;
    claimed: number;
    unclaimed: number;
    availability: Record<AvailabilityState, number> & { fresh: number; confirmedOpenBeds: number; newestConfirmation: string | null };
    pricing: Record<PriceState, number>;
    waiver: Record<string, number>;
    weeklyEmail: {
      contactsOnFile: number;
      optedIn: number;
      optedInByPhone: number;
      optedOut: number;
      wouldReceiveNow: number;
      notReceiving: Record<EmailExclusion, number>;
    };
    outreachLimits: {
      doNotCall: number;
      suppressedContactEmails: number;
      noPhoneOnFile: number;
      noContactEmailOnFile: number;
    };
    possibleDuplicateGroups: number;
  };
  geography: { byCounty: GeoRow[]; byCity: GeoRow[]; byZip: GeoRow[] };
  duplicates: DuplicateGroup[];
  callList: CallListRow[];
};

function emptyGeo(area: string, county: string): GeoRow {
  return { area, county, homes: 0, assistedLiving: 0, memoryCare: 0, confirmedOpenings: 0, confirmedFull: 0, stale: 0, neverConfirmed: 0, confirmedOpenBeds: 0, weeklyEmailOptIns: 0 };
}

function tally(map: Map<string, GeoRow>, key: string, area: string, county: string, h: InventoryHomeRow, av: AvailabilityState) {
  const g = map.get(key) ?? emptyGeo(area, county);
  g.homes += 1;
  if (h.careLevel.includes('ASSISTED')) g.assistedLiving += 1;
  if (h.careLevel.includes('MEMORY_CARE')) g.memoryCare += 1;
  if (av === 'confirmed_openings') {
    g.confirmedOpenings += 1;
    g.confirmedOpenBeds += h.availabilityCount ?? 0;
  } else if (av === 'confirmed_full') g.confirmedFull += 1;
  else if (av === 'stale') g.stale += 1;
  else if (av === 'never_confirmed') g.neverConfirmed += 1;
  if (h.availabilityContact?.optedIn) g.weeklyEmailOptIns += 1;
  map.set(key, g);
}

const geoSort = (a: GeoRow, b: GeoRow) => b.homes - a.homes || a.area.localeCompare(b.area);

export function buildInventoryReport(
  data: InventoryData,
  opts: { now?: Date; generatedAt?: Date; counties?: readonly string[]; cities?: readonly string[] } = {},
): InventoryReport {
  const nowDate = opts.now ?? new Date();
  const now = nowDate.getTime();
  const { homes, suppressions } = data;
  const pub = homes.filter(isPublicListing);

  const byStatus: Record<string, number> = {};
  for (const h of homes) byStatus[h.status] = (byStatus[h.status] ?? 0) + 1;

  const publicByCareType: Record<string, number> = {};
  const availability = { confirmed_openings: 0, confirmed_full: 0, confirmed_no_count: 0, stale: 0, never_confirmed: 0, fresh: 0, confirmedOpenBeds: 0, newestConfirmation: null as string | null };
  const pricing: Record<PriceState, number> = { confirmed: 0, estimate: 0, stale: 0, none: 0 };
  const waiver: Record<string, number> = {};
  const notReceiving = Object.fromEntries(EMAIL_EXCLUSIONS.map((r) => [r, 0])) as Record<EmailExclusion, number>;
  const weeklyEmail = { contactsOnFile: 0, optedIn: 0, optedInByPhone: 0, optedOut: 0, wouldReceiveNow: 0, notReceiving };
  const outreachLimits = { doNotCall: 0, suppressedContactEmails: 0, noPhoneOnFile: 0, noContactEmailOnFile: 0 };
  const byCounty = new Map<string, GeoRow>();
  const byCity = new Map<string, GeoRow>();
  const byZip = new Map<string, GeoRow>();
  let claimed = 0;
  let newest = 0;

  for (const h of pub) {
    for (const c of new Set(h.careLevel)) publicByCareType[c] = (publicByCareType[c] ?? 0) + 1;
    if (isClaimed(h)) claimed += 1;

    const av = availabilityState(h, now);
    availability[av] += 1;
    if (av === 'confirmed_openings') availability.confirmedOpenBeds += h.availabilityCount ?? 0;
    if (av !== 'stale' && av !== 'never_confirmed') availability.fresh += 1;
    if (h.availabilityVerifiedAt) newest = Math.max(newest, h.availabilityVerifiedAt.getTime());

    pricing[priceState(h, now)] += 1;
    waiver[h.medicaidWaiverStatus] = (waiver[h.medicaidWaiverStatus] ?? 0) + 1;

    const consent = consentStatus(h);
    if (h.availabilityContact) weeklyEmail.contactsOnFile += 1;
    if (consent === 'opted_in' || consent === 'opted_in_by_phone') weeklyEmail.optedIn += 1;
    if (consent === 'opted_in_by_phone') weeklyEmail.optedInByPhone += 1;
    if (consent === 'opted_out') weeklyEmail.optedOut += 1;
    const email = weeklyEmailEligibility(h, now, suppressions);
    if (email.eligible) weeklyEmail.wouldReceiveNow += 1;
    else notReceiving[email.reason] += 1;

    if (h.doNotCall) outreachLimits.doNotCall += 1;
    if (!h.phone) outreachLimits.noPhoneOnFile += 1;
    const contactEmail = (h.availabilityContact?.email ?? '').trim().toLowerCase();
    if (!contactEmail) outreachLimits.noContactEmailOnFile += 1;
    else if (suppressions.has(contactEmail)) outreachLimits.suppressedContactEmails += 1;

    const city = h.address?.city?.trim() || '(no city)';
    const county = countyForCity(h.address?.city) ?? '(county not mapped)';
    const zip = h.address?.zipCode?.trim() || '(no ZIP)';
    tally(byCounty, county, county, county, h, av);
    tally(byCity, `${cityKey(city) || city}`, city, county, h, av);
    tally(byZip, zip, zip, county, h, av);
  }

  const duplicates = findDuplicates(pub);
  return {
    generatedAt: (opts.generatedAt ?? new Date()).toISOString(),
    asOf: nowDate.toISOString(),
    availabilityFreshDays: AVAILABILITY_FRESH_DAYS,
    summary: {
      totalFacilities: homes.length,
      byStatus,
      demoFacilities: homes.filter((h) => h.isDemo).length,
      publicFacilities: pub.length,
      notPublic: homes.length - pub.length,
      publicByCareType,
      claimed,
      unclaimed: pub.length - claimed,
      availability: { ...availability, newestConfirmation: newest ? new Date(newest).toISOString() : null },
      pricing,
      waiver,
      weeklyEmail,
      outreachLimits,
      possibleDuplicateGroups: duplicates.length,
    },
    geography: {
      byCounty: [...byCounty.values()].sort(geoSort),
      byCity: [...byCity.values()].sort(geoSort),
      byZip: [...byZip.values()].sort(geoSort),
    },
    duplicates,
    callList: buildCallList(homes, now, suppressions, { counties: opts.counties, cities: opts.cities }),
  };
}

// ---------------------------------------------------------------------------
// Terminal summary
// ---------------------------------------------------------------------------

const EXCLUSION_LABEL: Record<EmailExclusion, string> = {
  no_contact: 'no contact on file',
  opted_out: 'contact not opted in',
  not_public: 'listing not live',
  do_not_call: 'do-not-call',
  unclaimed_without_phone_consent: 'unclaimed, consent not taken by phone',
  unanswered_email_open: 'last email still unanswered',
  confirmed_recently: `confirmed in the last ${PING_SKIP_IF_VERIFIED_DAYS} days`,
  no_email: 'no email address',
  text_message_preferred: 'prefers text messages (not connected)',
  email_suppressed: 'email bounced or unsubscribed',
};

export function renderSummaryText(r: InventoryReport): string {
  const s = r.summary;
  const L: string[] = [];
  const row = (label: string, value: string | number) => L.push(`  ${label.padEnd(46)} ${String(value).padStart(6)}`);
  const pairs = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]);

  L.push('CareLinkAI facility inventory (read-only)');
  L.push(`Generated ${r.generatedAt}   Freshness as of ${r.asOf}   Fresh window ${r.availabilityFreshDays} days`);
  L.push('');
  L.push('INVENTORY');
  row('Facilities in the database', s.totalFacilities);
  for (const [k, v] of pairs(s.byStatus)) row(`  status ${k}`, v);
  row('Demo rows (never public)', s.demoFacilities);
  row('Public listings (live, not demo)', s.publicFacilities);
  row('Not public', s.notPublic);
  for (const [k, v] of pairs(s.publicByCareType)) row(`  public with ${CARE_TYPE_LABEL[k] ?? k}`, v);
  row('Claimed', s.claimed);
  row('Unclaimed', s.unclaimed);
  row('Possible duplicate groups', s.possibleDuplicateGroups);
  L.push('');
  L.push('AVAILABILITY (public listings)');
  row('Fresh', s.availability.fresh);
  row('  confirmed openings', s.availability.confirmed_openings);
  row('  confirmed full (zero openings)', s.availability.confirmed_full);
  row('  confirmed without a number', s.availability.confirmed_no_count);
  row('Stale (confirmation expired)', s.availability.stale);
  row('Never confirmed', s.availability.never_confirmed);
  row('Confirmed open beds, total', s.availability.confirmedOpenBeds);
  row('Newest confirmation', s.availability.newestConfirmation ? s.availability.newestConfirmation.slice(0, 10) : 'none');
  L.push('');
  L.push('STARTING PRICE (public listings)');
  row('Stated by the home, current', s.pricing.confirmed);
  row('Estimate (public page, planner, families)', s.pricing.estimate);
  row('Out of date', s.pricing.stale);
  row('None on file', s.pricing.none);
  L.push('');
  L.push('MEDICAID WAIVER (public listings)');
  for (const [k, v] of pairs(s.waiver)) row(k, v);
  L.push('');
  L.push('WEEKLY AVAILABILITY EMAIL (public listings)');
  row('Contacts on file', s.weeklyEmail.contactsOnFile);
  row('Opted in', s.weeklyEmail.optedIn);
  row('  of which consent taken by phone', s.weeklyEmail.optedInByPhone);
  row('Opted out', s.weeklyEmail.optedOut);
  row('Would receive an email if a run started now', s.weeklyEmail.wouldReceiveNow);
  for (const reason of EMAIL_EXCLUSIONS) {
    const n = s.weeklyEmail.notReceiving[reason];
    if (n > 0) row(`  not receiving: ${EXCLUSION_LABEL[reason]}`, n);
  }
  L.push('');
  L.push('OUTREACH LIMITS (public listings)');
  row('Do-not-call (left off the call list)', s.outreachLimits.doNotCall);
  row('Contact emails on the suppression list', s.outreachLimits.suppressedContactEmails);
  row('No phone on file', s.outreachLimits.noPhoneOnFile);
  row('No contact email on file', s.outreachLimits.noContactEmailOnFile);
  L.push('');
  L.push('BY COUNTY (public listings)');
  L.push(`  ${'County'.padEnd(22)} ${'Homes'.padStart(5)} ${'AL'.padStart(4)} ${'MC'.padStart(4)} ${'Open'.padStart(5)} ${'Full'.padStart(5)} ${'Stale'.padStart(5)} ${'Never'.padStart(5)} ${'Beds'.padStart(5)} ${'Opt-in'.padStart(6)}`);
  for (const g of r.geography.byCounty) {
    L.push(`  ${g.area.padEnd(22)} ${String(g.homes).padStart(5)} ${String(g.assistedLiving).padStart(4)} ${String(g.memoryCare).padStart(4)} ${String(g.confirmedOpenings).padStart(5)} ${String(g.confirmedFull).padStart(5)} ${String(g.stale).padStart(5)} ${String(g.neverConfirmed).padStart(5)} ${String(g.confirmedOpenBeds).padStart(5)} ${String(g.weeklyEmailOptIns).padStart(6)}`);
  }
  L.push('');
  L.push('CALL LIST');
  row('Homes on the list', r.callList.length);
  for (const p of [1, 2, 3, 4, 5, 6]) {
    const n = r.callList.filter((c) => c.priority === p).length;
    if (n > 0) row(`  ${p}. ${CALL_PRIORITY_LABEL[p]}`, n);
  }
  if (r.duplicates.length > 0) {
    L.push('');
    L.push('POSSIBLE DUPLICATES (public listings)');
    for (const d of r.duplicates) {
      L.push(`  ${d.kind === 'license' ? `ODH license ${d.key}` : 'same name and city'}: ${d.homes.map((h) => `${h.name} [${h.city ?? '?'}] ${h.id}`).join('  |  ')}`);
    }
  }
  L.push('');
  L.push('City and ZIP tables and the full call list: add --json, or --csv for the call list alone.');
  return L.join('\n') + '\n';
}
