/** GET /api/staff/pilot/homes?q= — public directory homes by name or city, top 10 (STAFF, ADMIN). Listing facts only. */
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { searchDirectoryHomes } from '@/lib/pilot/staff-queue';
import { staffActor } from '@/lib/pilot/staff-auth';

export async function GET(request: NextRequest) {
  const actor = await staffActor();
  if (actor instanceof NextResponse) return actor;
  return NextResponse.json({ homes: await searchDirectoryHomes(request.nextUrl.searchParams.get('q') ?? '') });
}
