/**
 * OL-272: POST /api/auth/register is limited to 10 attempts per IP per hour,
 * counted before the body is read. Bypassed only with ALLOW_DEV_ENDPOINTS=1 (e2e).
 */
import { NextRequest } from 'next/server';

jest.mock('@/lib/sentry', () => ({ captureError: jest.fn() }));
jest.mock('@/lib/email', () => ({ sendVerificationEmail: jest.fn(async () => true) }));
jest.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: jest.fn(), create: jest.fn() }, $transaction: jest.fn() } }));

import { prisma } from '@/lib/prisma';
import { POST } from '@/app/api/auth/register/route';

const post = (ip: string) =>
  POST(new NextRequest('http://localhost/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ email: 'not-an-email' }) }));

beforeEach(() => { delete process.env.ALLOW_DEV_ENDPOINTS; });

it('the 11th attempt from one address is refused with 429 before anything is read or stored', async () => {
  for (let i = 0; i < 10; i++) expect((await post('203.0.113.50')).status).toBe(400);
  const res = await post('203.0.113.50');
  expect(res.status).toBe(429);
  expect((await res.json()).success).toBe(false);
  expect((prisma as any).user.findUnique).not.toHaveBeenCalled();
});

it('another address is not affected', async () => {
  expect((await post('203.0.113.51')).status).toBe(400);
});

it('e2e bypass: no limit when ALLOW_DEV_ENDPOINTS=1', async () => {
  process.env.ALLOW_DEV_ENDPOINTS = '1';
  for (let i = 0; i < 12; i++) expect((await post('203.0.113.52')).status).toBe(400);
});
