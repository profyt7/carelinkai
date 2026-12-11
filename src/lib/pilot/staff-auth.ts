import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { requireRole } from '@/lib/auth-utils';
import type { StaffActor } from '@/lib/pilot/staff-queue';

/** STAFF and ADMIN only. Returns the actor, or the 401 / 403 response to send. */
export async function staffActor(): Promise<StaffActor | NextResponse> {
  try {
    const u = (await requireRole([UserRole.STAFF, UserRole.ADMIN])) as { id: string; role: string };
    return { id: u.id, role: String(u.role) };
  } catch (error: any) {
    if (error?.name === 'UnauthenticatedError') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
}
