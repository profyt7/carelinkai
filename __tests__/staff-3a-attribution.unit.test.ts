/**
 * Planner pilot 3a: every admin action is attributed (OL-273), and a role change
 * is audited before any STAFF account exists.
 */
import fs from 'fs';
import path from 'path';

const session: { current: any } = { current: null };
const requireRoleMock = jest.fn();
const createAuditLog = jest.fn(async (_: any) => undefined);
const recordPHIAccess = jest.fn(async (..._a: any[]) => undefined);
const updateAvailability = jest.fn(async (_: any) => ({ count: 2 }));
const upsertAvailabilityContact = jest.fn(async (_: any) => ({ id: 'c1' }));
const resolvePingByAdmin = jest.fn(async (_: any) => ({ count: 1 }));

jest.mock('next-auth', () => ({ getServerSession: async () => session.current }));
jest.mock('@/lib/auth', () => ({ authOptions: {} }));
jest.mock('@/lib/cloudinary', () => ({ deleteFromCloudinary: jest.fn() }));
jest.mock('@/lib/audit', () => ({ createAuditLog: (a: any) => createAuditLog(a), recordPHIAccess: (...a: any[]) => recordPHIAccess(...a) }));
jest.mock('@/lib/auth-utils', () => ({ requireRole: (...a: any[]) => requireRoleMock(...a) }));
jest.mock('@/lib/availability/availability', () => ({
  ...jest.requireActual('@/lib/availability/availability'),
  updateAvailability: (a: any) => updateAvailability(a),
}));
jest.mock('@/lib/availability/ping-engine', () => ({
  upsertAvailabilityContact: (a: any) => upsertAvailabilityContact(a),
  resolvePingByAdmin: (a: any) => resolvePingByAdmin(a),
  buildAdminPingView: jest.fn(async () => ({})),
  sendPingBatch: jest.fn(),
}));
jest.mock('@/lib/prisma', () => {
  const p: any = {
    user: { findUnique: jest.fn(), update: jest.fn() },
    assistedLivingHome: { findUnique: jest.fn(), update: jest.fn() },
    facilityQuoteReport: { updateMany: jest.fn(), findMany: jest.fn(async () => []) },
    placementSearch: { findUnique: jest.fn() },
    facilityResponse: { findMany: jest.fn(async () => []) },
  };
  return { prisma: p };
});

import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
const P = prisma as any;

const ADMIN = { id: 'admin-1', role: 'ADMIN' };
const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  jest.clearAllMocks();
  session.current = { user: ADMIN };
  requireRoleMock.mockResolvedValue(ADMIN);
});

describe('PATCH /api/admin/users/[id] — role change', () => {
  const load = async () => (await import('@/app/api/admin/users/[id]/route')).PATCH;
  const ROW = { id: 'u1', email: 'p@example.test', firstName: 'P', lastName: 'Q', role: 'STAFF', status: 'ACTIVE', createdAt: new Date(), lastLoginAt: null, emailVerified: null };

  it('writes an audit entry naming the admin and both roles, and ends the user’s sessions', async () => {
    P.user.findUnique.mockResolvedValue({ role: 'FAMILY' });
    P.user.update.mockResolvedValue(ROW);
    const res = await (await load())(json('/api/admin/users/u1', 'PATCH', { role: 'STAFF' }), { params: { id: 'u1' } });
    expect(res.status).toBe(200);
    expect(P.user.update.mock.calls[0][0].data).toEqual({ role: 'STAFF', sessionVersion: { increment: 1 } });
    expect(createAuditLog).toHaveBeenCalledTimes(1);
    expect(createAuditLog.mock.calls[0][0]).toMatchObject({
      userId: 'admin-1', action: 'UPDATE', resourceType: 'User', resourceId: 'u1', metadata: { field: 'role', from: 'FAMILY', to: 'STAFF' },
    });
    // No name or email in the audit text.
    expect(JSON.stringify(createAuditLog.mock.calls[0][0])).not.toMatch(/example\.test/);
  });

  it('never returns the password hash or 2FA secret', async () => {
    P.user.findUnique.mockResolvedValue({ role: 'FAMILY' });
    P.user.update.mockResolvedValue(ROW);
    await (await load())(json('/api/admin/users/u1', 'PATCH', { role: 'STAFF' }), { params: { id: 'u1' } });
    const select = P.user.update.mock.calls[0][0].select;
    expect(Object.keys(select).sort()).toEqual(['createdAt', 'email', 'emailVerified', 'firstName', 'id', 'lastLoginAt', 'lastName', 'role', 'status']);
  });

  it('a change that is not a role change writes no role audit and keeps sessions', async () => {
    P.user.findUnique.mockResolvedValue({ role: 'STAFF' });
    P.user.update.mockResolvedValue(ROW);
    await (await load())(json('/api/admin/users/u1', 'PATCH', { role: 'STAFF', firstName: 'New' }), { params: { id: 'u1' } });
    expect(P.user.update.mock.calls[0][0].data).toEqual({ role: 'STAFF', firstName: 'New' });
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it('refuses an unknown role, a missing user, and any non-admin caller (STAFF included)', async () => {
    const PATCH = await load();
    expect((await PATCH(json('/api/admin/users/u1', 'PATCH', { role: 'SUPERUSER' }), { params: { id: 'u1' } })).status).toBe(400);
    P.user.findUnique.mockResolvedValue(null);
    expect((await PATCH(json('/api/admin/users/u1', 'PATCH', { role: 'STAFF' }), { params: { id: 'u1' } })).status).toBe(404);
    for (const role of ['STAFF', 'OPERATOR', 'DISCHARGE_PLANNER']) {
      session.current = { user: { id: 'x', role } };
      expect((await PATCH(json('/api/admin/users/u1', 'PATCH', { role: 'ADMIN' }), { params: { id: 'u1' } })).status).toBe(403);
    }
    expect(P.user.update).not.toHaveBeenCalled();
    expect(createAuditLog).not.toHaveBeenCalled();
  });
});

describe('POST /api/admin/homes/[id]/availability — attributed', () => {
  const load = async () => (await import('@/app/api/admin/homes/[id]/availability/route')).POST;

  it('a logged confirmation carries the admin as actor', async () => {
    P.assistedLivingHome.findUnique.mockResolvedValue({ id: 'h1' });
    const res = await (await load())(json('/api/admin/homes/h1/availability', 'POST', { source: 'CONCIERGE', count: 2 }), { params: { id: 'h1' } });
    expect(res.status).toBe(200);
    expect(updateAvailability).toHaveBeenCalledWith({ homeId: 'h1', count: 2, source: 'CONCIERGE', actor: { userId: 'admin-1', role: 'ADMIN' } });
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it('a contact / consent change is audited with field names only', async () => {
    P.assistedLivingHome.findUnique.mockResolvedValue({ id: 'h1' });
    await (await load())(json('/api/admin/homes/h1/availability', 'POST', { contactMobile: '2165550100', availabilityOptIn: true }), { params: { id: 'h1' } });
    expect(createAuditLog.mock.calls[0][0]).toMatchObject({ userId: 'admin-1', resourceType: 'AssistedLivingHome', resourceId: 'h1', metadata: { changed: ['contactMobile', 'availabilityOptIn'] } });
    expect(JSON.stringify(createAuditLog.mock.calls[0][0])).not.toContain('5550100');
  });
});

describe('POST /api/admin/homes/[id]/pricing — quote verification is audited', () => {
  it('names the admin, the report and the home; nothing when no report matched', async () => {
    const { POST } = await import('@/app/api/admin/homes/[id]/pricing/route');
    P.assistedLivingHome.findUnique.mockResolvedValue({ id: 'h1' });
    P.facilityQuoteReport.updateMany.mockResolvedValue({ count: 1 });
    expect((await POST(json('/api/admin/homes/h1/pricing', 'POST', { action: 'verify', reportId: 'q1' }), { params: { id: 'h1' } })).status).toBe(200);
    expect(createAuditLog.mock.calls[0][0]).toMatchObject({ userId: 'admin-1', resourceType: 'FacilityQuoteReport', resourceId: 'q1', metadata: { homeId: 'h1' } });
    createAuditLog.mockClear();
    P.facilityQuoteReport.updateMany.mockResolvedValue({ count: 0 });
    await POST(json('/api/admin/homes/h1/pricing', 'POST', { action: 'verify', reportId: 'nope' }), { params: { id: 'h1' } });
    expect(createAuditLog).not.toHaveBeenCalled();
  });
});

describe('/api/admin/availability-pings — attributed', () => {
  it('PATCH (resolve a ping by hand) passes the admin as actor', async () => {
    const { PATCH } = await import('@/app/api/admin/availability-pings/route');
    const res = await PATCH(json('/api/admin/availability-pings', 'PATCH', { pingId: 'p1', count: 1 }));
    expect(res.status).toBe(200);
    expect(resolvePingByAdmin).toHaveBeenCalledWith({ pingId: 'p1', count: 1, actor: { userId: 'admin-1', role: 'ADMIN' } });
  });

  it('a non-admin gets 403 and nothing is written', async () => {
    requireRoleMock.mockRejectedValue(new Error('no'));
    const { PATCH } = await import('@/app/api/admin/availability-pings/route');
    expect((await PATCH(json('/api/admin/availability-pings', 'PATCH', { pingId: 'p1', count: 1 }))).status).toBe(403);
    expect(resolvePingByAdmin).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/concierge/[id] — the view is recorded', () => {
  it('records who opened the request', async () => {
    const { GET } = await import('@/app/api/admin/concierge/[id]/route');
    P.placementSearch.findUnique.mockResolvedValue(null);
    expect((await GET(json('/api/admin/concierge/s1', 'GET'), { params: { id: 's1' } })).status).toBe(404);
    expect(recordPHIAccess).not.toHaveBeenCalled();
    P.placementSearch.findUnique.mockResolvedValue({ id: 's1', isConcierge: true });
    expect((await GET(json('/api/admin/concierge/s1', 'GET'), { params: { id: 's1' } })).status).toBe(200);
    expect(recordPHIAccess).toHaveBeenCalledTimes(1);
    expect(recordPHIAccess.mock.calls[0].slice(0, 5)).toEqual(['admin-1', 'PlacementSearch', 's1', 'operations: concierge request review', true]);
  });
});

describe('source: every admin-side history write names its actor', () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
  it('contact edits, shortlist rows and the operator contact route pass an actor', () => {
    expect(read('src/lib/availability/ping-engine.ts')).toMatch(/actor: input\.actor \?\? null|actor: args\.actor \?\? null/);
    const fre = read('src/lib/concierge/facility-response-engine.ts');
    // The three shortlist events and the admitted event (the home's own tokenized answer has no signed-in actor).
    expect(fre.match(/actor: args\.actor \?\? null/g)?.length).toBe(4);
    expect(read('src/app/api/admin/concierge/[id]/route.ts')).toMatch(/createFacilityResponsesForShortlist\(\{[\s\S]{0,400}actor: \{ userId: admin\.id, role: admin\.role \}/);
    expect(read('src/app/api/operator/availability-contact/route.ts')).toMatch(/upsertAvailabilityContact\(\{[^\n]*actor:/);
    expect(read('src/app/api/admin/availability-pings/route.ts')).toMatch(/upsertAvailabilityContact\(\{[^\n]*actor \}\)/);
  });
});
