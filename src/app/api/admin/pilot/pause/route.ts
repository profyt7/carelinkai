/**
 * GET / PUT /api/admin/pilot/pause — the planner pilot's pause switch.
 * ADMIN only. PUT body is exactly `{ "paused": true | false }`; every change is
 * written to the audit log with the admin's user id. Default (no row): paused.
 */

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { requireRole } from '@/lib/auth-utils';
import { isPilotPaused, setPilotPaused } from '@/lib/pilot/pause';

const bodySchema = z.object({ paused: z.boolean() }).strict();

function authError(error: any): NextResponse | null {
  if (error?.name === 'UnauthenticatedError') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (error?.name === 'UnauthorizedError') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return null;
}

export async function GET() {
  try {
    await requireRole([UserRole.ADMIN]);
    return NextResponse.json({ paused: await isPilotPaused() });
  } catch (error: any) {
    return authError(error) ?? NextResponse.json({ error: 'Failed to read pilot pause setting' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await requireRole([UserRole.ADMIN]);
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Body must be exactly { "paused": true | false }' }, { status: 400 });
    }
    const result = await setPilotPaused(parsed.data.paused, { userId: user.id });
    return NextResponse.json(result);
  } catch (error: any) {
    if (authError(error)) return authError(error)!;
    console.error('[admin/pilot/pause] update failed:', error?.name ?? 'Error');
    return NextResponse.json({ error: 'Failed to update pilot pause setting' }, { status: 500 });
  }
}
