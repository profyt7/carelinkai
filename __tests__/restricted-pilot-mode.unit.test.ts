/**
 * Restricted pilot mode (plan item A3). One admin setting that narrows the product to
 * the free planner pilot. OFF by default (no row), ON only for an exact `true`, and a
 * database error reads as ON. While it is on, the server refuses the older planner
 * portal, Family Concierge intake and payment links, and planner self-registration,
 * BEFORE the session or the request body is read. Nothing is deleted.
 */
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';

const state: { row: { value: unknown } | null; throwOnRead: boolean } = { row: null, throwOnRead: false };
const session: { user: { id: string; role: string } | null } = { user: null };
const audit = jest.fn(async (_o: any) => ({ id: 'a1' }));
const requireRole = jest.fn(async (roles: string[]) => {
  if (!session.user) { const e = new Error('no session'); e.name = 'UnauthenticatedError'; throw e; }
  if (!roles.includes(session.user.role)) { const e = new Error('forbidden'); e.name = 'UnauthorizedError'; throw e; }
  return session.user;
});
const orderFindMany = jest.fn(async (_a: any) => [] as any[]);
const orderFindUnique = jest.fn(async (_a: any) => null);
const send = jest.fn();

jest.mock('resend', () => ({ Resend: jest.fn(() => ({ emails: { send } })) }));
jest.mock('@/lib/email/recipient-guard', () => ({ createGuardedResend: jest.fn(() => ({ emails: { send } })) }));
jest.mock('@/lib/prisma', () => ({
  prisma: {
    systemSettings: {
      findUnique: jest.fn(async () => { if (state.throwOnRead) throw new Error('db down'); return state.row; }),
      upsert: jest.fn(async ({ create, update }: any) => { state.row = { value: state.row ? update.value : create.value }; return state.row; }),
    },
    conciergeOrder: { findMany: (a: any) => orderFindMany(a), findUnique: (a: any) => orderFindUnique(a), updateMany: jest.fn(async () => ({ count: 0 })) },
  },
}));
jest.mock('@/lib/audit', () => ({ createAuditLog: (o: any) => audit(o) }));
jest.mock('@/lib/auth-utils', () => ({
  requireRole: (roles: string[]) => requireRole(roles),
  requireAuth: jest.fn(async () => { throw new Error('session must not be read'); }),
  phiStepUpResponse: () => null,
}));

import { prisma } from '@/lib/prisma';
import {
  RESTRICTED_PILOT_CODE,
  RESTRICTED_PILOT_KEY,
  RESTRICTED_PILOT_PAGE_TTL_MS,
  clearRestrictedPilotPageCache,
  isRestrictedPilotMode,
  isRestrictedPilotModeForPage,
  restrictedPilotResponse,
  setRestrictedPilotMode,
} from '@/lib/pilot/restricted-mode';
import { GET as adminGet, PUT as adminPut } from '@/app/api/admin/pilot/restricted/route';
import { POST as searchPost } from '@/app/api/discharge-planner/search/route';
import { GET as dpConciergeGet, POST as dpConciergePost } from '@/app/api/discharge-planner/concierge/route';
import { POST as dpTourPost } from '@/app/api/discharge-planner/concierge/[id]/tour/route';
import { GET as dpRequestsGet, PATCH as dpRequestsPatch } from '@/app/api/discharge-planner/requests/route';
import { GET as dpHistoryGet } from '@/app/api/discharge-planner/history/route';
import { GET as dpDashboardGet } from '@/app/api/discharge-planner/dashboard/route';
import { GET as dpAnalyticsGet } from '@/app/api/discharge-planner/analytics/route';
import { POST as conciergeRequestPost } from '@/app/api/concierge/request/route';
import { GET as upsellGet } from '@/app/api/family/concierge-upsell/route';
import { runConciergeOrderSweep, sendPaymentLink } from '@/lib/concierge/pay-when-ready';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const req = (url: string, method = 'GET', body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const put = (body: unknown) => adminPut(new NextRequest('http://localhost/api/admin/pilot/restricted', { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => {
  jest.clearAllMocks();
  state.row = null;
  state.throwOnRead = false;
  session.user = { id: 'admin-1', role: 'ADMIN' };
  clearRestrictedPilotPageCache();
});

describe('isRestrictedPilotMode: off by default, on only for an exact true, fails closed', () => {
  it('no row → off (shipping the code changes nothing)', async () => { expect(await isRestrictedPilotMode()).toBe(false); });
  it('exactly true → on; false → off', async () => {
    state.row = { value: true }; expect(await isRestrictedPilotMode()).toBe(true);
    state.row = { value: false }; expect(await isRestrictedPilotMode()).toBe(false);
  });
  it.each([['true'], [1], [null], [{}], [[]], ['on']])('any other stored value (%p) → off', async (v) => {
    state.row = { value: v };
    expect(await isRestrictedPilotMode()).toBe(false);
  });
  it('database error → on', async () => {
    state.throwOnRead = true;
    expect(await isRestrictedPilotMode()).toBe(true);
  });
});

describe('page cache', () => {
  it('reuses the answer for 30 seconds, then reads again', async () => {
    const t0 = 1_000_000;
    expect(await isRestrictedPilotModeForPage(t0)).toBe(false);
    state.row = { value: true };
    expect(await isRestrictedPilotModeForPage(t0 + RESTRICTED_PILOT_PAGE_TTL_MS - 1)).toBe(false);
    expect(await isRestrictedPilotModeForPage(t0 + RESTRICTED_PILOT_PAGE_TTL_MS)).toBe(true);
    expect((prisma as any).systemSettings.findUnique).toHaveBeenCalledTimes(2);
  });
  it('a change through setRestrictedPilotMode clears it', async () => {
    expect(await isRestrictedPilotModeForPage(5)).toBe(false);
    await setRestrictedPilotMode(true, { userId: 'admin-1' });
    expect(await isRestrictedPilotModeForPage(6)).toBe(true);
  });
});

describe('setRestrictedPilotMode', () => {
  it('stores the value under one key and audits who changed it, with from/to', async () => {
    expect(await setRestrictedPilotMode(true, { userId: 'admin-1' })).toEqual({ was: false, restricted: true });
    expect((prisma as any).systemSettings.upsert.mock.calls[0][0].where).toEqual({ key: RESTRICTED_PILOT_KEY });
    expect(await isRestrictedPilotMode()).toBe(true);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'admin-1', action: 'UPDATE', resourceType: 'SystemSettings', resourceId: RESTRICTED_PILOT_KEY, metadata: { from: false, to: true },
    }));
  });
});

describe('/api/admin/pilot/restricted', () => {
  it('GET: admin sees the state (off by default)', async () => {
    const res = await adminGet();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ restricted: false });
  });
  it.each([['STAFF'], ['OPERATOR'], ['DISCHARGE_PLANNER'], ['FAMILY']])('%s is refused (403) on GET and PUT; nothing changes', async (role) => {
    session.user = { id: 'u1', role };
    expect((await adminGet()).status).toBe(403);
    expect((await put({ restricted: true })).status).toBe(403);
    expect(state.row).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });
  it('signed out → 401', async () => {
    session.user = null;
    expect((await adminGet()).status).toBe(401);
    expect((await put({ restricted: true })).status).toBe(401);
  });
  it('PUT turns it on and off; each change is attributed to the admin', async () => {
    let res = await put({ restricted: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ was: false, restricted: true });
    res = await put({ restricted: false });
    expect(await res.json()).toEqual({ was: true, restricted: false });
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit.mock.calls.every((c) => c[0].userId === 'admin-1')).toBe(true);
  });
  it.each([[{}], [{ restricted: 'yes' }], [{ restricted: true, extra: 1 }], ['not json']])('a body that is not exactly { restricted: boolean } (%p) → 400, nothing stored', async (body) => {
    expect((await put(body)).status).toBe(400);
    expect(state.row).toBeNull();
  });
});

describe('restrictedPilotResponse', () => {
  it('off → null', async () => { expect(await restrictedPilotResponse('planner_portal')).toBeNull(); });
  it('on → 403 with the code, a plain message and no caching', async () => {
    state.row = { value: true };
    const res = await restrictedPilotResponse('planner_portal');
    expect(res!.status).toBe(403);
    expect(res!.headers.get('cache-control')).toBe('no-store');
    const body = await res!.json();
    expect(body.code).toBe(RESTRICTED_PILOT_CODE);
    expect(body.error).toMatch(/\/request/);
  });
});

describe('ON: the older planner portal refuses on the server before the session or body is read', () => {
  const calls: [string, () => Promise<Response>][] = [
    ['POST search', () => searchPost(req('/api/discharge-planner/search', 'POST', { query: 'a free-text description of a patient' }))],
    ['POST concierge', () => dpConciergePost(req('/api/discharge-planner/concierge', 'POST', { searchId: 's1', patientInfo: { patientName: 'x', medicalNeeds: 'y' } }))],
    ['GET concierge', () => dpConciergeGet()],
    ['POST concierge tour', () => dpTourPost(req('/api/discharge-planner/concierge/s1/tour', 'POST', {}), { params: { id: 's1' } })],
    ['GET requests', () => dpRequestsGet(req('/api/discharge-planner/requests'))],
    ['PATCH requests', () => dpRequestsPatch(req('/api/discharge-planner/requests', 'PATCH', {}))],
    ['GET history', () => dpHistoryGet(req('/api/discharge-planner/history'))],
    ['GET dashboard', () => dpDashboardGet(req('/api/discharge-planner/dashboard'))],
    ['GET analytics', () => dpAnalyticsGet(req('/api/discharge-planner/analytics'))],
  ];
  it.each(calls)('%s → 403 RESTRICTED_PILOT_MODE, no session read', async (_name, call) => {
    state.row = { value: true };
    const res = await call();
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe(RESTRICTED_PILOT_CODE);
    expect(requireRole).not.toHaveBeenCalled();
  });
  it.each(calls)('%s → not refused by the mode while it is OFF (reaches the sign-in check)', async (_name, call) => {
    session.user = null;
    const res = await call();
    expect(requireRole).toHaveBeenCalled();
    expect(res.status).not.toBe(200);
    const body = await res.json().catch(() => ({}));
    expect(body.code).not.toBe(RESTRICTED_PILOT_CODE);
  });
});

describe('every handler in the older planner portal starts with the gate', () => {
  const files = [
    'src/app/api/discharge-planner/search/route.ts',
    'src/app/api/discharge-planner/concierge/route.ts',
    'src/app/api/discharge-planner/concierge/[id]/tour/route.ts',
    'src/app/api/discharge-planner/requests/route.ts',
    'src/app/api/discharge-planner/history/route.ts',
    'src/app/api/discharge-planner/dashboard/route.ts',
    'src/app/api/discharge-planner/analytics/route.ts',
  ];
  it.each(files)('%s', (f) => {
    const src = read(f);
    const handlers = src.match(/export async function (GET|POST|PUT|PATCH|DELETE)\([^)]*\)[^{]*\{/g) ?? [];
    expect(handlers.length).toBeGreaterThan(0);
    for (const h of handlers) {
      const after = src.slice(src.indexOf(h) + h.length, src.indexOf(h) + h.length + 400);
      expect(after.replace(/\s*\/\/[^\n]*\n/g, '\n').trim().startsWith("const closed = await restrictedPilotResponse('planner_portal');")).toBe(true);
    }
  });
  it.each(['search', 'requests', 'history', 'concierge', 'analytics'])('the /discharge-planner/%s page redirects to /request while the mode is on', (dir) => {
    const src = read(`src/app/discharge-planner/${dir}/layout.tsx`);
    expect(src).toContain("if (await isRestrictedPilotMode()) redirect('/request');");
  });
  it('the planner landing page redirects too', () => {
    expect(read('src/app/discharge-planner/page.tsx')).toContain('if (await isRestrictedPilotMode()) redirect("/request");');
  });
});

describe('the planner search route never logs what a planner typed', () => {
  const src = read('src/app/api/discharge-planner/search/route.ts');
  it('no console call carries the query, the parsed criteria, the AI scoring or a raw error', () => {
    const logs = src.match(/console\.(log|info|warn|error)\([^;]*\);/g) ?? [];
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) expect(l).not.toMatch(/,\s*(query|parsedCriteria|scoringResults|e|error)\s*\)/);
  });
});

describe('ON: Family Concierge takes nothing new and sends no payment link', () => {
  it('POST /api/concierge/request → 403 before the body is read', async () => {
    state.row = { value: true };
    const res = await conciergeRequestPost(req('/api/concierge/request', 'POST', { contactName: 'A', email: 'a@example.com' }));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe(RESTRICTED_PILOT_CODE);
    expect(body.feature).toBe('family_concierge');
  });
  it('sendPaymentLink refuses a pasted link and a configured link, and looks nothing up', async () => {
    state.row = { value: true };
    const actor = { userId: 'admin-1', role: 'ADMIN' } as any;
    const pasted = await sendPaymentLink({ orderId: 'o1', paymentLinkUrl: 'https://buy.stripe.com/test_123', actor });
    expect(pasted).toEqual(expect.objectContaining({ ok: false, code: 403 }));
    process.env['CONCIERGE_PAYMENT_LINK_URL'] = 'https://buy.stripe.com/live_abc';
    try {
      const configured = await sendPaymentLink({ orderId: 'o1', actor });
      expect(configured).toEqual(expect.objectContaining({ ok: false, code: 403 }));
    } finally {
      delete process.env['CONCIERGE_PAYMENT_LINK_URL'];
    }
    expect(orderFindUnique).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('the hourly sweep still expires old orders but sends no reminder', async () => {
    state.row = { value: true };
    const result = await runConciergeOrderSweep(new Date('2027-01-10T00:00:00Z'));
    expect(result).toEqual({ reminded: 0, expired: 0 });
    expect(orderFindMany).toHaveBeenCalledTimes(1); // the expiry query only
    expect(send).not.toHaveBeenCalled();
  });
  it('OFF: the sweep runs both the expiry and the reminder query', async () => {
    await runConciergeOrderSweep(new Date('2027-01-10T00:00:00Z'));
    expect(orderFindMany).toHaveBeenCalledTimes(2);
  });
  it('the family dashboard shows no concierge card', async () => {
    state.row = { value: true };
    session.user = { id: 'fam-1', role: 'FAMILY' };
    const res = await upsellGet();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ card: null, lane: null });
  });
  it('the /concierge page renders a paused notice instead of the offer', () => {
    const src = read('src/app/concierge/page.tsx');
    expect(src).toContain('if (await isRestrictedPilotModeForPage()) {');
    expect(src).toContain('data-testid="concierge-paused"');
    const paused = src.slice(src.indexOf('data-testid="concierge-paused"'), src.indexOf('<ConciergeIntro />'));
    expect(paused).not.toMatch(/\$|ConciergeIntro|CONCIERGE_OFFER/);
  });
});

describe('ON: a discharge planner cannot self-register', () => {
  const src = read('src/app/api/auth/register/route.ts');
  it('the register route refuses the planner role before any database write', () => {
    const gate = src.indexOf("const closed = await restrictedPilotResponse('planner_signup');");
    expect(gate).toBeGreaterThan(-1);
    expect(src.slice(gate - 200, gate)).toContain("if (role === 'DISCHARGE_PLANNER') {");
    const firstWrite = Math.min(...['prisma.user.create', 'tx.user.create', 'prisma.$transaction'].map((n) => src.indexOf(n)).filter((i) => i > -1));
    expect(gate).toBeLessThan(firstWrite);
  });
  it('homepage planner buttons go to /request while the mode is on', () => {
    const home = read('src/app/HomePageClient.tsx');
    expect(home).not.toContain('<Link href="/auth/register?role=discharge_planner"');
    expect(home.match(/restrictedPilot \? '\/request' : '\/auth\/register\?role=discharge_planner'/g)?.length).toBe(2);
  });
});

describe('homepage: the paused offers are hidden while the mode is on', () => {
  const home = read('src/app/HomePageClient.tsx');
  const page = read('src/app/page.tsx');
  it('the server page reads the setting, passes it down and turns Provider Boost off', () => {
    expect(page).toContain('const restrictedPilot = await isRestrictedPilotModeForPage();');
    expect(page).toContain("providerBoostOn={!restrictedPilot && isPaidFeatureEnabled('PROVIDER_BOOST')}");
    expect(page).toContain('restrictedPilot={restrictedPilot}');
  });
  it('defaults to off in the client component', () => {
    expect(home).toContain('  restrictedPilot = false,');
  });
  it.each([
    ['the Family Concierge section', 'data-testid="home-concierge-section"'],
    ['the "I\'m a Caregiver" button', 'href="/auth/register?role=caregiver"'],
    ['the caregiver-hire FAQ', 'Can operators hire caregivers directly from the marketplace?'],
    ['the affiliate FAQ', 'How does the affiliate referral program work?'],
  ])('%s sits inside a !restrictedPilot block', (_name, marker) => {
    const at = home.indexOf(marker);
    expect(at).toBeGreaterThan(-1);
    const before = home.slice(Math.max(0, at - 700), at);
    expect(before.lastIndexOf('{!restrictedPilot && (')).toBeGreaterThan(-1);
  });
  it('the caregiver how-it-works card is conditional and the card count follows it', () => {
    const at = home.indexOf('{/* For Caregivers */}');
    expect(at).toBeGreaterThan(-1);
    expect(home.slice(at, at + 120)).toContain('{!restrictedPilot && (');
    expect(home).toContain('data-cards={(providerListingOn ? 5 : 4) - (restrictedPilot ? 1 : 0)}');
  });
  it('the caregiver and affiliate tabs and their buttons are conditional', () => {
    expect(home).toContain("{!restrictedPilot && activeBenefitTab === 'caregivers' && (");
    expect(home).toContain("{!restrictedPilot && activeBenefitTab === 'affiliates' && (");
    for (const key of ["setActiveBenefitTab('caregivers')", "setActiveBenefitTab('affiliates')"]) {
      const at = home.indexOf(key);
      expect(home.slice(at - 120, at)).toContain('{!restrictedPilot && (');
    }
  });
});
