/**
 * Planner pilot (step 2a): the pause switch. Default is PAUSED and it fails closed:
 * the form is open only when the stored value is exactly `false`. ADMIN only; every
 * change is written to the audit log with the admin's id.
 */
import { NextRequest } from 'next/server';

const state: { row: { value: unknown } | null; throwOnRead: boolean } = { row: null, throwOnRead: false };
const session: { user: { id: string; role: string } | null } = { user: null };
const audit = jest.fn(async (_o: any) => ({ id: 'a1' }));

jest.mock('@/lib/prisma', () => ({
  prisma: {
    systemSettings: {
      findUnique: jest.fn(async () => { if (state.throwOnRead) throw new Error('db down'); return state.row; }),
      upsert: jest.fn(async ({ create, update }: any) => { state.row = { value: state.row ? update.value : create.value }; return state.row; }),
    },
  },
}));
jest.mock('@/lib/audit', () => ({ createAuditLog: (o: any) => audit(o) }));
jest.mock('@/lib/auth-utils', () => {
  class UnauthenticatedError extends Error { name = 'UnauthenticatedError'; }
  class UnauthorizedError extends Error { name = 'UnauthorizedError'; }
  return {
    requireRole: jest.fn(async (roles: string[]) => {
      if (!session.user) throw new UnauthenticatedError('no session');
      if (!roles.includes(session.user.role)) throw new UnauthorizedError('forbidden');
      return session.user;
    }),
  };
});

import { prisma } from '@/lib/prisma';
import { PILOT_PAUSE_KEY, isPilotPaused, setPilotPaused } from '@/lib/pilot/pause';
import { GET, PUT } from '@/app/api/admin/pilot/pause/route';

const put = (body: unknown) => PUT(new NextRequest('http://localhost/api/admin/pilot/pause', { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => {
  jest.clearAllMocks();
  state.row = null;
  state.throwOnRead = false;
  session.user = { id: 'admin-1', role: 'ADMIN' };
});

describe('isPilotPaused: default paused, fails closed', () => {
  it('no row → paused', async () => { expect(await isPilotPaused()).toBe(true); });
  it('value true → paused; exactly false → open', async () => {
    state.row = { value: true }; expect(await isPilotPaused()).toBe(true);
    state.row = { value: false }; expect(await isPilotPaused()).toBe(false);
  });
  it.each([['false'], [0], [null], [{}], [[]], ['']])('any other stored value (%p) → paused', async (v) => {
    state.row = { value: v };
    expect(await isPilotPaused()).toBe(true);
  });
  it('database error → paused', async () => {
    state.row = { value: false };
    state.throwOnRead = true;
    expect(await isPilotPaused()).toBe(true);
  });
});

describe('setPilotPaused', () => {
  it('stores the value under one key and audits who changed it, with from/to', async () => {
    expect(await setPilotPaused(false, { userId: 'admin-1' })).toEqual({ was: true, paused: false });
    expect((prisma as any).systemSettings.upsert.mock.calls[0][0].where).toEqual({ key: PILOT_PAUSE_KEY });
    expect(await isPilotPaused()).toBe(false);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'admin-1', action: 'UPDATE', resourceType: 'SystemSettings', resourceId: PILOT_PAUSE_KEY, metadata: { from: true, to: false },
    }));
    expect(await setPilotPaused(true, { userId: 'admin-1' })).toEqual({ was: false, paused: true });
    expect(await isPilotPaused()).toBe(true);
  });
});

describe('/api/admin/pilot/pause', () => {
  it('GET: admin sees the state (paused by default)', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ paused: true });
  });

  it.each([['STAFF'], ['OPERATOR'], ['DISCHARGE_PLANNER'], ['FAMILY']])('%s is refused (403) on GET and PUT; nothing changes', async (role) => {
    session.user = { id: 'u-2', role };
    expect((await GET()).status).toBe(403);
    expect((await put({ paused: false })).status).toBe(403);
    expect((prisma as any).systemSettings.upsert).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('signed out → 401', async () => {
    session.user = null;
    expect((await GET()).status).toBe(401);
    expect((await put({ paused: false })).status).toBe(401);
  });

  it('PUT opens and re-pauses; each change is attributed to the admin', async () => {
    const opened = await put({ paused: false });
    expect(opened.status).toBe(200);
    expect(await opened.json()).toEqual({ was: true, paused: false });
    expect(await (await put({ paused: true })).json()).toEqual({ was: false, paused: true });
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit.mock.calls.map((c) => c[0].userId)).toEqual(['admin-1', 'admin-1']);
  });

  it.each([[{ paused: 'false' }], [{ paused: 0 }], [{}], [{ paused: false, extra: 1 }], ['not json'], [null]])('PUT rejects a body that is not exactly { paused: boolean } (%p) → 400, nothing changes', async (body) => {
    expect((await put(body)).status).toBe(400);
    expect((prisma as any).systemSettings.upsert).not.toHaveBeenCalled();
  });
});
