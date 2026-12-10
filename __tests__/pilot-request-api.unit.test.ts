/**
 * Planner pilot (step 2b): POST /api/pilot/request.
 * Paused by default; no patient field is ever written; no email or facility
 * contact; the answer never reveals whether an email has an account; weekly cap
 * (test requests excluded); a repeat within 24h makes no second row.
 */
import { NextRequest } from 'next/server';

type Row = Record<string, any>;
const db: { paused: unknown; users: Row[]; searches: Row[]; events: Row[] } = { paused: undefined, users: [], searches: [], events: [] };
const sent = jest.fn();

jest.mock('@/lib/sentry', () => ({ captureError: jest.fn() }));
// Any attempt to send mail from this path fails the test.
jest.mock('@/lib/email', () => new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : (...a: unknown[]) => sent(k, ...a)) }));
jest.mock('@/lib/email/transactional', () => ({ sendEmail: (...a: unknown[]) => sent('sendEmail', ...a) }));
jest.mock('@/lib/events/record-event', () => ({ recordEvent: jest.fn(async (_tx: unknown, e: Row) => { db.events.push(e); }) }));
jest.mock('@/lib/prisma', () => {
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'createdAt') return row.createdAt >= (v as any).gte;
      if (k === 'needs') return JSON.stringify(row.needs) === JSON.stringify((v as any).equals);
      return row[k] === v;
    });
  const p: any = {
    systemSettings: { findUnique: jest.fn(async () => (db.paused === undefined ? null : { value: db.paused })) },
    user: {
      findUnique: jest.fn(async ({ where }: any) => db.users.find((u) => u.email === where.email) ?? null),
      create: jest.fn(async ({ data }: any) => { const u = { id: `u${db.users.length + 1}`, ...data }; db.users.push(u); return u; }),
    },
    placementSearch: {
      findFirst: jest.fn(async ({ where }: any) => db.searches.find((s) => matches(s, where)) ?? null),
      count: jest.fn(async ({ where }: any) => db.searches.filter((s) => matches(s, where)).length),
      create: jest.fn(async ({ data }: any) => { const s = { id: `s${db.searches.length + 1}`, createdAt: new Date(), ...data }; db.searches.push(s); return s; }),
    },
    $executeRaw: jest.fn(async () => 1),
  };
  p.$transaction = jest.fn(async (fn: any) => fn(p));
  return { prisma: p };
});

import { prisma } from '@/lib/prisma';
import { POST } from '@/app/api/pilot/request/route';
import { mintPilotRenderToken } from '@/lib/pilot/render-token';
import { PILOT_WEEKLY_CAP } from '@/lib/pilot/create-request';
import { createFacilityResponsesForShortlist } from '@/lib/concierge/facility-response-engine';
import { SUPPRESSED_TEST } from '@/lib/concierge/test-orders';

const p = prisma as any;
let ipSeq = 0;
let emailSeq = 0;
let testEmail = '';
const freshToken = () => mintPilotRenderToken(Date.now() - 10_000);
const body = (extra: Record<string, unknown> = {}) => ({
  firstName: 'Dana', lastName: 'Reyes', email: testEmail, jobRole: 'SOCIAL_WORKER', employerCode: 'not-listed',
  careLevel: 'MEMORY_CARE', payerOption: 'MEDICAID_PENDING', region: 'CLEVELAND', timeline: 'TWO_WEEKS', needs: ['WANDERING', 'INSULIN'],
  renderToken: freshToken(), company_url: '', ...extra,
});
const post = (b: unknown, ip = `198.51.100.${++ipSeq}`) =>
  POST(new NextRequest('http://localhost/api/pilot/request', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: typeof b === 'string' ? b : JSON.stringify(b) }));
const seedSearches = (n: number, extra: Row = {}) => {
  for (let i = 0; i < n; i++) db.searches.push({ id: `seed${i}`, userId: 'other', source: 'pilot_form', isTest: false, createdAt: new Date(), needs: [], ...extra });
};

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXTAUTH_SECRET = 'pilot-api-test-secret';
  testEmail = `planner${++emailSeq}@hospital.example`;
  db.paused = false; db.users = []; db.searches = []; db.events = [];
});
afterEach(() => { expect(sent).not.toHaveBeenCalled(); });

describe('pause switch', () => {
  it.each([[undefined], [true], ['false'], [null]])('refuses with 503 and stores nothing when the setting is %p', async (value) => {
    db.paused = value;
    const res = await post(body());
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('PILOT_PAUSED');
    expect(db.users).toHaveLength(0);
    expect(db.searches).toHaveLength(0);
  });
});

describe('an accepted request', () => {
  it('creates a planner account with no password and a request with fixed codes only', async () => {
    const res = await post(body());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    expect(db.users).toHaveLength(1);
    expect(db.users[0]).toMatchObject({ email: testEmail, firstName: 'Dana', lastName: 'Reyes', passwordHash: null, role: 'DISCHARGE_PLANNER', status: 'PENDING' });
    expect(db.users[0].dischargePlannerProfile.create).toEqual({ organization: 'Not listed', title: 'Social worker' });

    expect(db.searches).toHaveLength(1);
    const s = db.searches[0];
    expect(s).toMatchObject({
      userId: 'u1', source: 'pilot_form', isConcierge: true, conciergeStatus: 'SUBMITTED', isTest: false,
      region: 'CLEVELAND', timeline: 'TWO_WEEKS', needs: ['INSULIN', 'WANDERING'], payerOption: 'MEDICAID_PENDING', employerCode: 'not-listed',
      careLevel: 'Memory care', payerSource: null, payerLane: 'UNKNOWN',
    });
    expect(db.events).toHaveLength(1);
  });

  it('never writes a patient field, a ZIP, or the planner name/email onto the request', async () => {
    await post(body());
    const s = db.searches[0];
    expect(s).not.toHaveProperty('patientInfo');
    expect(s).not.toHaveProperty('intakeZip');
    const stored = JSON.stringify({ ...s, createdAt: undefined, conciergeSubmittedAt: undefined });
    expect(stored).not.toMatch(/dana|reyes|planner\d|hospital\.example/i);
    expect(Object.keys(s.parsedCriteria).sort()).toEqual(['careLevel', 'employerCode', 'jobRole', 'needs', 'payerOption', 'region', 'source', 'timeline']);
    expect(s.queryText).toBe('Planner pilot request · Memory care · Cleveland (city) · Within two weeks · Medicaid-pending');
    expect(JSON.stringify(db.events)).not.toMatch(/dana|reyes|planner\d|hospital\.example/i);
  });

  it('Medicaid-pending is never fee-eligible; private pay is', async () => {
    await post(body());
    await post(body({ email: 'b@hospital.example', payerOption: 'PRIVATE_PAY' }));
    expect(db.searches.map((s) => s.payerLane)).toEqual(['UNKNOWN', 'FEE_ELIGIBLE']);
  });
});

describe('what is refused', () => {
  it.each(['notes', 'patientName', 'patientInfo', 'zip', 'phone', 'employerOther'])('400 on the unknown key %s, value not echoed', async (key) => {
    const res = await post(body({ [key]: 'Jane Roe 01/02/1940' }));
    expect(res.status).toBe(400);
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain('Jane Roe');
    expect(db.users).toHaveLength(0);
    expect(db.searches).toHaveLength(0);
  });

  it('400 on free text in a list field, a bad name, or a body that is not JSON', async () => {
    expect((await post(body({ region: '44106' }))).status).toBe(400);
    expect((await post(body({ firstName: 'Room 12B' }))).status).toBe(400);
    expect((await post('not json')).status).toBe(400);
    expect(db.searches).toHaveLength(0);
  });

  it('400 on a missing, forged or expired form token', async () => {
    expect((await post(body({ renderToken: 'nope' }))).status).toBe(400);
    expect((await post(body({ renderToken: mintPilotRenderToken(Date.now() - 3 * 60 * 60 * 1000) }))).status).toBe(400);
    expect(db.searches).toHaveLength(0);
  });

  it('a filled honeypot or an instant submit gets the normal answer and stores nothing', async () => {
    const bot = await post(body({ company_url: 'http://spam.example' }));
    const fast = await post(body({ renderToken: mintPilotRenderToken() }));
    for (const res of [bot, fast]) { expect(res.status).toBe(200); expect(await res.json()).toEqual({ ok: true }); }
    expect(db.users).toHaveLength(0);
    expect(db.searches).toHaveLength(0);
  });
});

describe('the answer does not reveal whether an email has an account', () => {
  const answer = async (res: Response) => ({ status: res.status, body: await res.json() });

  it('same status and body for a new email, an existing planner, and a non-planner account', async () => {
    db.users.push({ id: 'dp-1', email: 'planner@hospital.example', role: 'DISCHARGE_PLANNER', status: 'ACTIVE' });
    db.users.push({ id: 'op-1', email: 'owner@home.example', role: 'OPERATOR', status: 'ACTIVE' });
    db.users.push({ id: 'dp-2', email: 'closed@hospital.example', role: 'DISCHARGE_PLANNER', status: 'SUSPENDED' });

    const fresh = await answer(await post(body({ email: 'new@hospital.example' })));
    const planner = await answer(await post(body({ email: 'planner@hospital.example' })));
    const operator = await answer(await post(body({ email: 'owner@home.example' })));
    const closed = await answer(await post(body({ email: 'closed@hospital.example' })));
    expect(planner).toEqual(fresh);
    expect(operator).toEqual(fresh);
    expect(closed).toEqual(fresh);

    // Existing planner: request filed under their account, their record untouched. Others: nothing filed.
    expect(db.searches.map((s) => s.userId)).toEqual([expect.stringMatching(/^u/), 'dp-1']);
    expect(p.user.create).toHaveBeenCalledTimes(1);
  });

  it('a repeat within 24 hours (same email, same answers, any needs order) makes no second request', async () => {
    const first = await answer(await post(body()));
    const again = await answer(await post(body({ needs: ['INSULIN', 'WANDERING'] })));
    expect(again).toEqual(first);
    expect(db.searches).toHaveLength(1);

    await post(body({ region: 'LAKE_COUNTY' }));
    expect(db.searches).toHaveLength(2);
  });

  it('the same answers after 24 hours are a new request', async () => {
    await post(body());
    db.searches[0].createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await post(body());
    expect(db.searches).toHaveLength(2);
  });
});

describe('weekly cap', () => {
  it(`refuses request ${PILOT_WEEKLY_CAP + 1} in 7 days with 409 PILOT_FULL`, async () => {
    seedSearches(PILOT_WEEKLY_CAP);
    const res = await post(body());
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('PILOT_FULL');
    expect(db.searches).toHaveLength(PILOT_WEEKLY_CAP);
    expect(db.users).toHaveLength(0);
  });

  it('requests older than 7 days and test requests do not count', async () => {
    seedSearches(PILOT_WEEKLY_CAP, { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) });
    seedSearches(PILOT_WEEKLY_CAP, { isTest: true });
    expect((await post(body())).status).toBe(200);
    expect(db.searches).toHaveLength(PILOT_WEEKLY_CAP * 2 + 1);
  });

  it('a test address is marked isTest and is accepted even when the week is full', async () => {
    seedSearches(PILOT_WEEKLY_CAP);
    expect((await post(body({ email: 'founder+test@hospital.example' }))).status).toBe(200);
    expect(db.searches.at(-1)).toMatchObject({ isTest: true, source: 'pilot_form' });
  });
});

describe('rate limits', () => {
  it('429 after 5 submits from one address in 10 minutes', async () => {
    const ip = '203.0.113.77';
    for (let i = 0; i < 5; i++) expect((await post(body({ email: `p${i}@hospital.example`, region: 'CLEVELAND' }), ip)).status).not.toBe(429);
    const res = await post(body({ email: 'p9@hospital.example' }), ip);
    expect(res.status).toBe(429);
  });

  it('429 after 3 submits for one email in an hour, from any address', async () => {
    const regions = ['CLEVELAND', 'EAST_SUBURBS', 'WEST_SUBURBS'];
    for (const region of regions) expect((await post(body({ email: 'same@hospital.example', region }))).status).toBe(200);
    expect((await post(body({ email: 'SAME@hospital.example', region: 'LAKE_COUNTY' }))).status).toBe(429);
    expect(db.searches).toHaveLength(3);
  });
});

describe('a test request never reaches a facility (10/31 safeguard)', () => {
  it('the facility engine suppresses every home for a pilot request marked isTest', async () => {
    await post(body({ email: 'founder+test@hospital.example' }));
    const s = db.searches[0];
    expect(s.isTest).toBe(true);
    p.placementSearch.findUnique = jest.fn(async () => ({ ...s, patientInfo: null, user: { dischargePlannerProfile: null } }));
    p.assistedLivingHome = { findMany: jest.fn(async () => [{ id: 'h1', name: 'Home One', isDemo: false, contactEmail: 'admissions@home.example', outreachEmail: null, operator: null }]) };
    p.facilityResponse = { create: jest.fn(), findFirst: jest.fn(), upsert: jest.fn() };
    const out = await createFacilityResponsesForShortlist({ searchId: s.id, homeIds: ['h1'] });
    expect(out).toEqual([{ responseId: '', homeId: 'h1', status: 'PENDING', delivery: SUPPRESSED_TEST }]);
    expect(p.facilityResponse.create).not.toHaveBeenCalled();
    expect(p.facilityResponse.upsert).not.toHaveBeenCalled();
  });
});
