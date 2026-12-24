/**
 * GET / PUT /api/admin/pilot/restricted — restricted pilot mode (see
 * src/lib/pilot/restricted-mode.ts). ADMIN only. PUT body is exactly
 * `{ "restricted": true | false }`; every change is written to the audit log with
 * the admin's user id. Default (no row): off.
 */

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { requireRole } from '@/lib/auth-utils';
import { isRestrictedPilotMode, setRestrictedPilotMode } from '@/lib/pilot/restricted-mode';

const bodySchema = z.object({ restricted: z.boolean() }).strict();

function authError(error: any): NextResponse | null {
  if (error?.name === 'UnauthenticatedError') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (error?.name === 'UnauthorizedError') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return null;
}

export async function GET() {
  try {
    await requireRole([UserRole.ADMIN]);
    return NextResponse.json({ restricted: await isRestrictedPilotMode() });
  } catch (error: any) {
    return authError(error) ?? NextResponse.json({ error: 'Failed to read restricted pilot mode' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await requireRole([UserRole.ADMIN]);
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Body must be exactly { "restricted": true | false }' }, { status: 400 });
    }
    const result = await setRestrictedPilotMode(parsed.data.restricted, { userId: user.id });
    return NextResponse.json(result);
  } catch (error: any) {
    if (authError(error)) return authError(error)!;
    console.error('[admin/pilot/restricted] update failed:', error?.name ?? 'Error');
    return NextResponse.json({ error: 'Failed to update restricted pilot mode' }, { status: 500 });
  }
}
