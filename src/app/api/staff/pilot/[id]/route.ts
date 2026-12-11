/**
 * GET   /api/staff/pilot/[id] — one pilot request (STAFF, ADMIN); 404 unless it is a confirmed
 *                               pilot-form request with no patient field.
 * PATCH /api/staff/pilot/[id] — { action: 'matching' } | { action: 'save_draft', homeIds: string[] }.
 * Strict body: no note, no availability, nothing that sends. See src/lib/pilot/staff-queue.ts.
 */
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { STAFF_DRAFT_MAX_HOMES, getPilotRequest, markPilotMatching, savePilotDraft } from '@/lib/pilot/staff-queue';
import { staffActor } from '@/lib/pilot/staff-auth';

const patchSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('matching') }).strict(),
  z.object({ action: z.literal('save_draft'), homeIds: z.array(z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/)).max(STAFF_DRAFT_MAX_HOMES) }).strict(),
]);

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const actor = await staffActor();
  if (actor instanceof NextResponse) return actor;
  try {
    const request = await getPilotRequest(params.id, actor);
    if (!request) return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    return NextResponse.json({ request });
  } catch {
    console.error('[staff/pilot/:id] get failed');
    return NextResponse.json({ error: 'Failed to load the request' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const actor = await staffActor();
  if (actor instanceof NextResponse) return actor;
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  try {
    const r = parsed.data.action === 'matching'
      ? await markPilotMatching(params.id, actor)
      : await savePilotDraft(params.id, parsed.data.homeIds, actor);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ok: true, request: r.request });
  } catch {
    console.error('[staff/pilot/:id] update failed');
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
}
