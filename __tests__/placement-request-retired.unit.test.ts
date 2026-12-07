/**
 * The legacy direct placement-request route emailed free-text patient details straight to each home's
 * operator. It is retired: it returns 410 and touches nothing (no session, body, database or email),
 * and the planner modal always submits to the concierge queue.
 */
import fs from 'fs';
import path from 'path';

const send = jest.fn();
jest.mock('resend', () => ({ Resend: jest.fn(() => ({ emails: { send } })) }));
jest.mock('@/lib/email/recipient-guard', () => ({ createGuardedResend: jest.fn(() => ({ emails: { send } })) }));
jest.mock('@/lib/prisma', () => ({ prisma: new Proxy({}, { get: () => { throw new Error('database must not be touched'); } }) }));
jest.mock('@/lib/auth-utils', () => ({ requireRole: jest.fn(() => { throw new Error('session must not be read'); }), phiStepUpResponse: () => null }));

import { POST } from '@/app/api/discharge-planner/placement-request/route';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

describe('legacy direct placement-request route', () => {
  it('returns 410 with a pointer to the concierge route and sends nothing', async () => {
    const res = await POST();
    expect(res.status).toBe(410);
    const body = await res.json();
    expect(body.code).toBe('PLACEMENT_REQUEST_RETIRED');
    expect(body.use).toBe('/api/discharge-planner/concierge');
    expect(send).not.toHaveBeenCalled();
  });

  it('exports no other method and has no email or database code left in it', () => {
    const src = read('src/app/api/discharge-planner/placement-request/route.ts');
    expect(src).not.toMatch(/export async function (GET|PUT|PATCH|DELETE)/);
    expect(src).not.toMatch(/resend|prisma|patientInfo|emails\.send/i);
  });

  it('the planner modal no longer has a direct mode or calls the retired route', () => {
    const modal = read('src/app/discharge-planner/search/_components/PlacementRequestModal.tsx');
    expect(modal).not.toContain('/api/discharge-planner/placement-request');
    expect(modal).not.toMatch(/'direct'/);
    expect(modal).toContain("'/api/discharge-planner/concierge'");
    const caller = read('src/app/discharge-planner/search/_components/SearchResults.tsx');
    expect(caller).not.toMatch(/mode=/);
  });
});
