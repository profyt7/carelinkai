/**
 * Planner pilot 3b: the STAFF queue.
 *  - shows only confirmed pilot-form requests with no patient field (else 404);
 *  - returns the planner's first name, last name, employer and job role, never email,
 *    phone, patient fields, ZIP, the request text or the care-team note;
 *  - two actions (mark matching, save a draft), both attributed; a draft never touches the
 *    planner-facing shortlist, never sends and never contacts a home;
 *  - no availability recording, no free-text field.
 */
import fs from 'fs';
import path from 'path';

const createAuditLog = jest.fn(async (_: any) => undefined);
const requireRoleMock = jest.fn();
jest.mock('@/lib/audit', () => ({ createAuditLog: (a: any) => createAuditLog(a) }));
jest.mock('@/lib/auth-utils', () => ({ requireRole: (...a: any[]) => requireRoleMock(...a) }));
jest.mock('@/lib/prisma', () => {
  const p: any = {
    placementSearch: { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    assistedLivingHome: { findMany: jest.fn() },
    entityEvent: { create: jest.fn().mockResolvedValue({ id: 'evt' }) },
    facilityResponse: { create: jest.fn(), createMany: jest.fn() },
  };
  p.$transaction = jest.fn(async (fn: any) => fn(p));
  return { prisma: p };
});

import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isStaffVisible, listPilotQueue, getPilotRequest, markPilotMatching, savePilotDraft, searchDirectoryHomes, toStaffRow } from '@/lib/pilot/staff-queue';
import { PILOT_EMPLOYERS } from '@/lib/pilot/employers';

const P = prisma as any;
const STAFF = { id: 'staff-1', role: 'STAFF' };
const EMPLOYER = PILOT_EMPLOYERS[0]!;
const row = (over: Record<string, unknown> = {}) => ({
  id: 's1', source: 'pilot_form', isConcierge: true, isTest: false, conciergeStatus: 'SUBMITTED',
  conciergeSubmittedAt: new Date('2026-12-10T15:00:00Z'), createdAt: new Date('2026-12-10T15:00:00Z'),
  careLevel: 'Assisted living', region: 'EAST_SUBURBS', timeline: 'THIS_WEEK', needs: ['OXYGEN'], payerOption: null,
  employerCode: EMPLOYER.code, patientInfo: null, intakeZip: null, searchResults: { matches: [] },
  user: { firstName: 'Dana', lastName: 'Reed', dischargePlannerProfile: { title: 'Social worker' } },
  ...over,
});
const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  jest.clearAllMocks();
  requireRoleMock.mockResolvedValue(STAFF);
  P.placementSearch.update.mockResolvedValue({});
});

describe('what the queue shows', () => {
  it('only confirmed pilot-form requests with no patient field', () => {
    expect(isStaffVisible(row())).toBe(true);
    expect(isStaffVisible(row({ source: 'dp_app' }))).toBe(false);
    expect(isStaffVisible(row({ source: null }))).toBe(false);
    expect(isStaffVisible(row({ source: 'concierge_page' }))).toBe(false);
    expect(isStaffVisible(row({ isConcierge: false }))).toBe(false);
    expect(isStaffVisible(row({ conciergeStatus: 'UNCONFIRMED' }))).toBe(false);
    expect(isStaffVisible(row({ conciergeStatus: null }))).toBe(false);
    expect(isStaffVisible(row({ patientInfo: { age: '80' } }))).toBe(false);
    expect(isStaffVisible(row({ patientInfo: {} }))).toBe(false);
    expect(isStaffVisible(row({ intakeZip: '44101' }))).toBe(false);
    expect(isStaffVisible(null)).toBe(false);
  });

  it('the query asks for pilot_form, not unconfirmed, and never selects email, phone, text or note columns', async () => {
    P.placementSearch.findMany.mockResolvedValue([row(), row({ id: 's2', patientInfo: { age: '80' } })]);
    const list = await listPilotQueue();
    expect(list.map((r) => r.id)).toEqual(['s1']); // the row with a patient field is dropped even if the query returned it
    const arg = P.placementSearch.findMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ isConcierge: true, source: 'pilot_form' });
    expect(JSON.stringify(arg.where)).toContain('UNCONFIRMED');
    expect(Object.keys(arg.select.user.select).sort()).toEqual(['dischargePlannerProfile', 'firstName', 'lastName']);
    expect(Object.keys(arg.select.user.select.dischargePlannerProfile.select)).toEqual(['title']);
    for (const k of ['queryText', 'conciergeNote', 'curatedHomes', 'parsedCriteria', 'payerSource']) expect(arg.select[k]).toBeUndefined();
  });

  it('returns first name, last name, employer and role; no email, phone, patient field, ZIP or text', () => {
    const out = toStaffRow({ ...row(), user: { firstName: 'Dana', lastName: 'Reed', email: 'dana@hospital.test', phone: '2165550100', dischargePlannerProfile: { title: 'Social worker' } } } as any);
    expect(out.planner).toEqual({ firstName: 'Dana', lastName: 'Reed', employer: expect.any(String), role: 'Social worker' });
    expect(Object.keys(out).sort()).toEqual(['canEdit', 'careLevel', 'draft', 'id', 'isTest', 'needs', 'payer', 'planner', 'region', 'status', 'submittedAt', 'timeline']);
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/hospital\.test|5550100|patientInfo|intakeZip|queryText|conciergeNote|email|phone/);
    expect(out.region).toBe('East suburbs');
    expect(out.needs).toEqual(['Oxygen']);
  });

  it('a request that is not a clean pilot request reads as not found, and the view is not logged', async () => {
    P.placementSearch.findFirst.mockResolvedValue(row({ patientInfo: { age: '80' } }));
    expect(await getPilotRequest('s1', STAFF)).toBeNull();
    P.placementSearch.findFirst.mockResolvedValue(null);
    expect(await getPilotRequest('nope', STAFF)).toBeNull();
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it('opening a request is written to the audit log with who opened it', async () => {
    P.placementSearch.findFirst.mockResolvedValue(row());
    expect((await getPilotRequest('s1', STAFF))?.id).toBe('s1');
    expect(createAuditLog.mock.calls[0][0]).toMatchObject({ userId: 'staff-1', action: 'READ', resourceType: 'PlacementSearch', resourceId: 's1', metadata: { role: 'STAFF' } });
  });
});

describe('actions are attributed and send nothing', () => {
  it('mark matching: SUBMITTED → MATCHING with the STAFF user as actor', async () => {
    P.placementSearch.findFirst.mockResolvedValue(row());
    const r = await markPilotMatching('s1', STAFF);
    expect(r.ok).toBe(true);
    expect(P.placementSearch.update.mock.calls[0][0]).toEqual({ where: { id: 's1' }, data: { conciergeStatus: 'MATCHING' } });
    expect(P.entityEvent.create.mock.calls[0][0].data).toMatchObject({ entityId: 's1', eventType: 'status.changed', actorUserId: 'staff-1', actorRole: 'STAFF', newValue: { status: 'MATCHING' } });
    expect(createAuditLog.mock.calls[0][0]).toMatchObject({ userId: 'staff-1', action: 'UPDATE', resourceId: 's1' });
  });

  it('mark matching is refused once the request has moved on', async () => {
    P.placementSearch.findFirst.mockResolvedValue(row({ conciergeStatus: 'MATCHING' }));
    expect(await markPilotMatching('s1', STAFF)).toMatchObject({ ok: false, status: 409 });
    expect(P.placementSearch.update).not.toHaveBeenCalled();
  });

  it('save draft: stored under searchResults.staffDraft; the planner-facing shortlist and status "ready" are untouched', async () => {
    P.placementSearch.findFirst.mockResolvedValue(row({ conciergeStatus: 'MATCHING' }));
    P.assistedLivingHome.findMany.mockResolvedValue([
      { id: 'h2', name: 'Beta House', address: { street: '2 Elm', city: 'Euclid', state: 'OH', zipCode: '44123' } },
      { id: 'h1', name: 'Alpha Home', address: { street: '1 Oak', city: 'Solon', state: 'OH', zipCode: '44139' } },
    ]);
    const r = await savePilotDraft('s1', ['h1', 'h2', 'h1'], STAFF);
    expect(r.ok).toBe(true);
    const data = P.placementSearch.update.mock.calls[0][0].data;
    expect(Object.keys(data)).toEqual(['searchResults']);
    expect(data.searchResults.matches).toEqual([]); // existing keys kept
    expect(data.searchResults.staffDraft.homes).toEqual([
      { homeId: 'h1', name: 'Alpha Home', address: '1 Oak, Solon, OH 44139' },
      { homeId: 'h2', name: 'Beta House', address: '2 Elm, Euclid, OH 44123' },
    ]);
    expect(data.searchResults.staffDraft.savedByUserId).toBe('staff-1');
    // Only public directory homes can be looked up.
    expect(P.assistedLivingHome.findMany.mock.calls[0][0].where).toMatchObject({ status: 'ACTIVE', isDemo: false });
    const ev = P.entityEvent.create.mock.calls.map((c: any) => c[0].data);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ eventType: 'draft_shortlist.saved', actorUserId: 'staff-1', actorRole: 'STAFF', newValue: { count: 2 } });
    expect(createAuditLog.mock.calls[0][0]).toMatchObject({ userId: 'staff-1', metadata: { role: 'STAFF', homeIds: ['h1', 'h2'] } });
    expect(P.facilityResponse.create).not.toHaveBeenCalled();
    expect(P.facilityResponse.createMany).not.toHaveBeenCalled();
  });

  it('save draft on a new request also marks it matching (two attributed history rows)', async () => {
    P.placementSearch.findFirst.mockResolvedValue(row());
    P.assistedLivingHome.findMany.mockResolvedValue([{ id: 'h1', name: 'Alpha Home', address: null }]);
    await savePilotDraft('s1', ['h1'], STAFF);
    expect(P.placementSearch.update.mock.calls[0][0].data.conciergeStatus).toBe('MATCHING');
    expect(P.entityEvent.create.mock.calls.map((c: any) => c[0].data.eventType)).toEqual(['status.changed', 'draft_shortlist.saved']);
  });

  it('save draft refuses demo / hidden / unknown homes, more than 10 homes, and a request that has moved on', async () => {
    P.placementSearch.findFirst.mockResolvedValue(row());
    P.assistedLivingHome.findMany.mockResolvedValue([{ id: 'h1', name: 'Alpha Home', address: null }]);
    expect(await savePilotDraft('s1', ['h1', 'demo-home'], STAFF)).toMatchObject({ ok: false, status: 400 });
    expect(await savePilotDraft('s1', Array.from({ length: 11 }, (_, i) => `h${i}`), STAFF)).toMatchObject({ ok: false, status: 400 });
    P.placementSearch.findFirst.mockResolvedValue(row({ conciergeStatus: 'SHORTLIST_READY' }));
    expect(await savePilotDraft('s1', ['h1'], STAFF)).toMatchObject({ ok: false, status: 409 });
    P.placementSearch.findFirst.mockResolvedValue(row({ intakeZip: '44101' }));
    expect(await savePilotDraft('s1', ['h1'], STAFF)).toMatchObject({ ok: false, status: 404 });
    expect(P.placementSearch.update).not.toHaveBeenCalled();
  });

  it('directory search returns listing facts only', async () => {
    P.assistedLivingHome.findMany.mockResolvedValue([{ id: 'h1', name: 'Alpha Home', availabilityCount: null, availabilityVerifiedAt: null, availabilitySource: null, address: null }]);
    const hits = await searchDirectoryHomes('alpha');
    expect(Object.keys(hits[0]!).sort()).toEqual(['address', 'availability', 'homeId', 'name']);
    const arg = P.assistedLivingHome.findMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ status: 'ACTIVE', isDemo: false });
    expect(arg.select.operator).toBeUndefined();
    expect(await searchDirectoryHomes('a')).toEqual([]);
  });
});

describe('API', () => {
  const idRoute = () => import('@/app/api/staff/pilot/[id]/route');

  it('STAFF and ADMIN only', async () => {
    const { GET } = await import('@/app/api/staff/pilot/route');
    P.placementSearch.findMany.mockResolvedValue([]);
    expect((await GET()).status).toBe(200);
    expect(requireRoleMock).toHaveBeenCalledWith(['STAFF', 'ADMIN']);
    requireRoleMock.mockRejectedValue(Object.assign(new Error('no'), { name: 'UnauthorizedError' }));
    expect((await GET()).status).toBe(403);
    expect((await (await idRoute()).GET(json('/api/staff/pilot/s1', 'GET'), { params: { id: 's1' } })).status).toBe(403);
    expect((await (await idRoute()).PATCH(json('/api/staff/pilot/s1', 'PATCH', { action: 'matching' }), { params: { id: 's1' } })).status).toBe(403);
    requireRoleMock.mockRejectedValue(Object.assign(new Error('no'), { name: 'UnauthenticatedError' }));
    expect((await GET()).status).toBe(401);
    expect(P.placementSearch.update).not.toHaveBeenCalled();
  });

  it('GET of a request that is not a clean pilot request is 404', async () => {
    P.placementSearch.findFirst.mockResolvedValue(row({ source: 'dp_app' }));
    expect((await (await idRoute()).GET(json('/api/staff/pilot/s1', 'GET'), { params: { id: 's1' } })).status).toBe(404);
  });

  it('the body is strict: no note, no availability, no send, no other action', async () => {
    const { PATCH } = await idRoute();
    P.placementSearch.findFirst.mockResolvedValue(row());
    const bad = [
      { action: 'matching', conciergeNote: 'hello' },
      { action: 'save_draft', homeIds: ['h1'], note: 'free text' },
      { action: 'save_draft', homeIds: ['h1'], notifyHomeIds: ['h1'] },
      { action: 'save_draft', homeIds: ['h1'], availabilityLabel: 'verified' },
      { action: 'save_draft', homeIds: [{ homeId: 'h1', confirmedAvailability: '2 beds' }] },
      { action: 'save_draft', homeIds: ['has space'] },
      { action: 'respond', curatedHomes: [{ homeId: 'h1' }] },
      { action: 'admitted', homeId: 'h1' },
      { action: 'set_test', isTest: true },
      {},
    ];
    for (const body of bad) expect({ body, status: (await PATCH(json('/api/staff/pilot/s1', 'PATCH', body), { params: { id: 's1' } })).status }).toEqual({ body, status: 400 });
    expect(P.placementSearch.update).not.toHaveBeenCalled();
  });
});

describe('source: the staff queue cannot email, text, contact a home or record availability', () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
  const FILES = [
    'src/lib/pilot/staff-queue.ts', 'src/lib/pilot/staff-auth.ts',
    'src/app/api/staff/pilot/route.ts', 'src/app/api/staff/pilot/[id]/route.ts', 'src/app/api/staff/pilot/homes/route.ts',
    'src/app/staff/pilot/page.tsx', 'src/app/staff/pilot/[id]/page.tsx', 'src/app/staff/pilot/[id]/DraftShortlist.tsx',
  ];
  it.each(FILES)('%s', (f) => {
    const imports = (read(f).match(/^import .*$/gm) ?? []).join('\n');
    expect(imports).not.toMatch(/@\/lib\/email|resend|twilio|sms|facility-response-engine|notifications|ping-engine|updateAvailability|manual-shortlist/i);
    const code = read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(code).not.toMatch(/curatedHomes|conciergeNote|SHORTLIST_READY'\s*[,}]\s*\)|updateAvailability|facilityResponse|<textarea|\.email\b|\.phone\b/);
  });
  it('the planner-facing list never returns the draft', () => {
    expect(read('src/app/api/discharge-planner/concierge/route.ts')).not.toMatch(/searchResults|staffDraft/);
  });
});
