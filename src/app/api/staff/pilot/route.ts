/** GET /api/staff/pilot — the planner pilot queue (STAFF, ADMIN). See src/lib/pilot/staff-queue.ts. */
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { listPilotQueue } from '@/lib/pilot/staff-queue';
import { staffActor } from '@/lib/pilot/staff-auth';

export async function GET() {
  const actor = await staffActor();
  if (actor instanceof NextResponse) return actor;
  try {
    return NextResponse.json({ requests: await listPilotQueue() });
  } catch {
    console.error('[staff/pilot] list failed');
    return NextResponse.json({ error: 'Failed to load the queue' }, { status: 500 });
  }
}
