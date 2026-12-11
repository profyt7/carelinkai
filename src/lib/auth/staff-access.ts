/**
 * What a STAFF account may reach. Everything else is refused.
 *
 * STAFF used to be near-admin (every home, resident and operator). It is now
 * the narrowest signed-in role: an explicit allowlist, enforced first in
 * src/middleware.ts (fail closed: a new page or API is blocked for STAFF until
 * it is added here) and again inside the scope helpers and route handlers.
 * Forced 2FA for STAFF is unchanged (two-factor-routes.ts).
 *
 * Edge- and client-safe: no Node APIs, no Prisma.
 */

/** Where a STAFF user lands, and where any blocked page request is sent. */
export const STAFF_HOME_PATH = '/staff';

/** Body `code` on the 403 a STAFF session gets from any API outside the allowlist. */
export const STAFF_FORBIDDEN_CODE = 'STAFF_NOT_ALLOWED';

/** Pages: sign-in / sign-out / 2FA setup / password reset, and the staff area (/staff, /staff/pilot). Nothing else. */
export const STAFF_ALLOWED_PAGE_PREFIXES: readonly string[] = ['/auth', STAFF_HOME_PATH];

/** APIs: NextAuth and the account's own sign-in / 2FA endpoints, and the pilot queue. Nothing else. */
export const STAFF_ALLOWED_API_PREFIXES: readonly string[] = ['/api/auth', '/api/staff/pilot'];

function underAny(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

export function isStaffRole(role: unknown): boolean {
  return String(role ?? '').toUpperCase() === 'STAFF';
}

export function isStaffAllowedPage(pathname: string): boolean {
  return underAny(pathname, STAFF_ALLOWED_PAGE_PREFIXES);
}

export function isStaffAllowedApi(pathname: string): boolean {
  return underAny(pathname, STAFF_ALLOWED_API_PREFIXES);
}
