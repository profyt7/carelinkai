/**
 * STAFF is allowlist-only (planner pilot step 3a).
 *
 * The middleware refuses a STAFF session every API and every signed-in page
 * that is not on the allowlist in src/lib/auth/staff-access.ts. The lists of
 * routes and pages below are read from the filesystem, so a NEW route or page
 * is blocked for STAFF by default and this test proves it; widening STAFF
 * access means editing the allowlist AND the expectations here.
 */
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { encode } from 'next-auth/jwt';
import { sessionCookieName } from '@/lib/auth/session-version';
import { middlewareRateLimitFor } from '@/lib/edge-rate-limit';
import { isPublicPage } from '@/lib/routing/public-routes';
import {
  STAFF_ALLOWED_API_PREFIXES, STAFF_ALLOWED_PAGE_PREFIXES, STAFF_FORBIDDEN_CODE, STAFF_HOME_PATH,
  isStaffAllowedApi, isStaffAllowedPage, isStaffRole,
} from '@/lib/auth/staff-access';
import { ROLE_PERMISSIONS } from '@/lib/permissions';
import { roleRequiresTwoFactor } from '@/lib/auth/two-factor-routes';
import { getNavForRole, flattenNav } from '@/config/navigation';
import { visibleAudiences } from '@/lib/howto/access';

const SECRET = 'test-nextauth-secret-staff-allowlist';
const OLD = process.env;
beforeAll(() => {
  process.env = { ...OLD, NEXTAUTH_SECRET: SECRET, NODE_ENV: 'test' } as NodeJS.ProcessEnv;
  delete process.env.NEXT_PUBLIC_E2E_AUTH_BYPASS;
});
afterAll(() => { process.env = OLD; });

const APP = path.join(process.cwd(), 'src/app');
function walk(dir: string, file: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, file, out);
    else if (e.name === file) out.push(full);
  }
  return out;
}
/** src/app/api/x/[id]/route.ts → /api/x/id1 (route groups dropped, dynamic segments filled). */
const toUrl = (file: string) =>
  '/' +
  path
    .relative(APP, path.dirname(file))
    .split(path.sep)
    .filter((s) => s && !/^\(.*\)$/.test(s))
    .map((s) => (s.startsWith('[[...') || s.startsWith('[...') ? 'a/b' : s.startsWith('[') ? `${s.replace(/[\[\]]/g, '')}1` : s))
    .join('/');

const API_PATHS = walk(path.join(APP, 'api'), 'route.ts').map(toUrl).sort();
const PAGE_PATHS = [...walk(APP, 'page.tsx'), ...walk(APP, 'page.ts')].map(toUrl).map((p) => (p === '/' ? '/' : p)).sort();

const STAFF = { id: 'u-staff', email: 'staff@example.test', role: 'STAFF', twoFactorSetupRequired: false };
const STAFF_NO_2FA = { ...STAFF, twoFactorSetupRequired: true };
const req = async (p: string, claims: Record<string, unknown>, method = 'GET') => {
  const cookie = await encode({ token: { sv: 0, ...claims }, secret: SECRET });
  return new NextRequest(`http://localhost${p}`, { method, headers: { cookie: `${sessionCookieName()}=${cookie}` } });
};
const run = async (r: NextRequest) => (await import('@/middleware')).default(r as any) as Promise<Response | undefined>;
// next-auth returns nothing for its own sign-in page: that is a pass-through too.
const passes = (r: Response | undefined) => !r || r.headers.get('x-middleware-next') === '1';

describe('the allowlist itself', () => {
  it('is exactly sign-in / 2FA, the staff pages and the pilot queue API', () => {
    expect([...STAFF_ALLOWED_API_PREFIXES]).toEqual(['/api/auth', '/api/staff/pilot']);
    expect([...STAFF_ALLOWED_PAGE_PREFIXES]).toEqual(['/auth', '/staff']);
    expect(STAFF_HOME_PATH).toBe('/staff');
  });

  it('matches whole segments only', () => {
    expect(isStaffAllowedApi('/api/auth/session')).toBe(true);
    expect(isStaffAllowedApi('/api/authx')).toBe(false);
    expect(isStaffAllowedApi('/api/admin/auth')).toBe(false);
    expect(isStaffAllowedPage('/staff')).toBe(true);
    expect(isStaffAllowedPage('/staffing')).toBe(false);
    expect(isStaffAllowedPage('/admin/staff')).toBe(false);
    expect(['STAFF', 'staff', 'ADMIN', undefined, null].map(isStaffRole)).toEqual([true, true, false, false, false]);
  });

  it('found the routes and pages on disk', () => {
    expect(API_PATHS.length).toBeGreaterThan(200);
    expect(PAGE_PATHS.length).toBeGreaterThan(100);
    expect(API_PATHS).toEqual(expect.arrayContaining(['/api/residents', '/api/admin/concierge', '/api/admin/users/id1', '/api/pilot/request']));
  });
});

describe('middleware: a STAFF session (2FA enrolled)', () => {
  it('every API route on disk outside the allowlist is 403', async () => {
    const wrong: Array<{ p: string; status: number }> = [];
    let checked = 0;
    for (const p of API_PATHS) {
      if (isStaffAllowedApi(p)) continue;
      // Session-less endpoints the middleware rate-limits and returns before any auth step (webhooks, password reset).
      if (middlewareRateLimitFor(p) !== null) continue;
      checked++;
      for (const method of ['GET', 'POST']) {
        const res = (await run(await req(p, STAFF, method)))!;
        const body = res.status === 403 ? await res.json().catch(() => ({})) : {};
        if (res.status !== 403 || body.code !== STAFF_FORBIDDEN_CODE) wrong.push({ p: `${method} ${p}`, status: res.status });
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(200);
  });

  it('allowlisted APIs pass', async () => {
    for (const p of ['/api/auth/session', '/api/auth/setup-2fa', '/api/auth/signout', '/api/staff/pilot', '/api/staff/pilot/s1', '/api/staff/pilot/homes']) expect({ p, ok: passes(await run(await req(p, STAFF))) }).toEqual({ p, ok: true });
  });

  it('every signed-in page on disk outside the allowlist redirects to /staff', async () => {
    const wrong: Array<{ p: string; status: number; to: string | null }> = [];
    let checked = 0;
    for (const p of PAGE_PATHS) {
      if (isPublicPage(p) || isStaffAllowedPage(p)) continue;
      checked++;
      const res = (await run(await req(p, STAFF)))!;
      const to = res.headers.get('location');
      if (res.status !== 307 || !to || new URL(to).pathname !== '/staff') wrong.push({ p, status: res.status, to });
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(80);
  });

  it('the staff page, the auth pages and public pages pass', async () => {
    for (const p of ['/staff', '/staff/pilot', '/staff/pilot/s1', '/auth/login', '/auth/setup-2fa', '/auth/logout', '/', '/cleveland', '/request']) {
      expect({ p, ok: passes(await run(await req(p, STAFF))) }).toEqual({ p, ok: true });
    }
  });

  it('the mock and e2e switches cannot route around it', async () => {
    const r = await req('/admin/users?mock=1', STAFF);
    const res = (await run(r))!;
    expect(new URL(res.headers.get('location')!).pathname).toBe('/staff');
    const h = await req('/operator/residents', STAFF);
    h.headers.set('x-e2e-bypass', '1');
    expect(new URL((await run(h))!.headers.get('location')!).pathname).toBe('/staff');
  });
});

describe('forced 2FA for STAFF is unchanged', () => {
  it('STAFF still requires 2FA', () => expect(roleRequiresTwoFactor('STAFF')).toBe(true));

  it('without an authenticator: APIs are 403 TWO_FACTOR_SETUP_REQUIRED and the staff page goes to setup', async () => {
    const api = (await run(await req('/api/admin/concierge', STAFF_NO_2FA)))!;
    expect(api.status).toBe(403);
    expect(await api.json()).toEqual({ error: 'TWO_FACTOR_SETUP_REQUIRED' });
    const page = (await run(await req('/staff', STAFF_NO_2FA)))!;
    expect(page.status).toBe(307);
    expect(new URL(page.headers.get('location')!).pathname).toBe('/auth/setup-2fa');
    expect(passes(await run(await req('/api/auth/setup-2fa', STAFF_NO_2FA)))).toBe(true);
  });
});

describe('other roles are not affected by the STAFF gate', () => {
  it.each([
    ['ADMIN', '/api/admin/concierge'], ['ADMIN', '/admin/users'], ['OPERATOR', '/api/operator/homes/h1'], ['OPERATOR', '/operator/homes'],
    ['DISCHARGE_PLANNER', '/discharge-planner'], ['FAMILY', '/dashboard'],
  ])('%s %s passes', async (role, p) => {
    expect(passes(await run(await req(p, { id: 'u', role, twoFactorSetupRequired: false, twoFactorStepUpRequired: false })))).toBe(true);
  });
});

describe('defence in depth: STAFF holds nothing outside the allowlist', () => {
  it('no permissions, a one-page menu, shared how-to guides only', () => {
    expect(ROLE_PERMISSIONS.STAFF).toEqual([]);
    expect(flattenNav(getNavForRole('STAFF')).map((i) => i.href)).toEqual(['/staff', '/staff/pilot']);
    expect([...visibleAudiences('STAFF')].sort()).toEqual(['family', 'getting-started']);
  });

  it('no handler or helper grants STAFF access by role name', () => {
    const offenders: string[] = [];
    const scan = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { scan(full); continue; }
        if (!/\.tsx?$/.test(e.name)) continue;
        if (full.endsWith(path.join('auth', 'staff-access.ts'))) continue; // the gate itself
        if (full.endsWith(path.join('pilot', 'staff-auth.ts'))) continue; // the pilot queue's STAFF + ADMIN guard
        const src = fs.readFileSync(full, 'utf8');
        // A role comparison or role list that names STAFF next to another role = a grant.
        if (/(===|!==)\s*(UserRole\.STAFF|["']STAFF["'])/.test(src) || /\[[^\]\n]*["']STAFF["'][^\]\n]*\]\.includes\(/.test(src)) offenders.push(path.relative(process.cwd(), full));
      }
    };
    scan(path.join(process.cwd(), 'src/app/api'));
    scan(path.join(process.cwd(), 'src/lib'));
    expect(offenders).toEqual([]);
  });
});
