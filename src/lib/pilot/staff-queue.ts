/**
 * Planner pilot queue for STAFF and ADMIN (step 3b).
 *
 * What this module may show and do, and nothing more:
 *  - Only requests filed by the public pilot form (`source 'pilot_form'`) that the
 *    planner has confirmed and that carry no patient field. Anything else reads as
 *    "not found" (the check is on the row, not on trust in the caller).
 *  - The planner's first name, last name, employer and job role. Never email, phone,
 *    patientInfo, ZIP, the request's text or the care-team note.
 *  - Two actions: mark a request as being worked on, and save a DRAFT shortlist of
 *    public directory homes. A draft is kept in `searchResults.staffDraft`; the planner
 *    never sees it, no home is contacted and no email is sent. An admin reviews the
 *    draft on the existing concierge screen and sends it.
 *  - No availability recording, no free-text note.
 * Every action records who did it (history row + audit log, ids only).
 */
import { AuditAction, type Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { createAuditLog } from '@/lib/audit';
import { recordEvent } from '@/lib/events/record-event';
import { availabilityView } from '@/lib/availability/availability';
import { findPilotEmployer, pilotEmployerLabel } from '@/lib/pilot/employers';
import { PILOT_NEEDS, PILOT_PAYER_OPTIONS, PILOT_REGIONS, PILOT_REQUEST_SOURCE, PILOT_TIMELINES, pilotLabel } from '@/lib/pilot/options';
import { NOT_UNCONFIRMED, isUnconfirmed } from '@/lib/pilot/unconfirmed';

export const STAFF_DRAFT_MAX_HOMES = 10;
/** Statuses in which the queue can still be worked. After the shortlist is sent the request is read-only here. */
export const STAFF_WORKABLE_STATUSES: readonly string[] = ['SUBMITTED', 'MATCHING'];

export type StaffActor = { id: string; role: string };

/** The only columns this module ever reads. No email, phone or text fields. */
const ROW_SELECT = {
  id: true,
  source: true,
  isConcierge: true,
  isTest: true,
  conciergeStatus: true,
  conciergeSubmittedAt: true,
  createdAt: true,
  careLevel: true,
  region: true,
  timeline: true,
  needs: true,
  payerOption: true,
  employerCode: true,
  // Read only to REFUSE rows that have them; never returned.
  patientInfo: true,
  intakeZip: true,
  searchResults: true,
  user: { select: { firstName: true, lastName: true, dischargePlannerProfile: { select: { title: true } } } },
} satisfies Prisma.PlacementSearchSelect;

type Row = Prisma.PlacementSearchGetPayload<{ select: typeof ROW_SELECT }>;

const QUEUE_WHERE: Prisma.PlacementSearchWhereInput = { isConcierge: true, source: PILOT_REQUEST_SOURCE, AND: [NOT_UNCONFIRMED] };

/** True only for a confirmed pilot-form request with no patient field set. */
export function isStaffVisible(row: Pick<Row, 'source' | 'isConcierge' | 'conciergeStatus' | 'patientInfo' | 'intakeZip'> | null | undefined): boolean {
  if (!row || !row.isConcierge || row.source !== PILOT_REQUEST_SOURCE) return false;
  if (isUnconfirmed(row) || !row.conciergeStatus || row.conciergeStatus === 'PENDING_PAYMENT') return false;
  if (row.patientInfo !== null && row.patientInfo !== undefined) return false;
  if (row.intakeZip) return false;
  return true;
}

export type StaffDraftHome = { homeId: string; name: string; address: string };
export type StaffQueueRow = {
  id: string;
  status: string;
  isTest: boolean;
  submittedAt: string;
  planner: { firstName: string; lastName: string; employer: string | null; role: string | null };
  careLevel: string | null;
  region: string | null;
  timeline: string | null;
  payer: string | null;
  needs: string[];
  draft: StaffDraftHome[];
  canEdit: boolean;
};

function readDraft(searchResults: unknown): StaffDraftHome[] {
  const homes = (searchResults as { staffDraft?: { homes?: unknown } } | null)?.staffDraft?.homes;
  if (!Array.isArray(homes)) return [];
  return homes
    .filter((h): h is StaffDraftHome => !!h && typeof (h as StaffDraftHome).homeId === 'string')
    .map((h) => ({ homeId: h.homeId, name: String(h.name ?? ''), address: String(h.address ?? '') }));
}

/** Exactly the fields a STAFF user may see. Built field by field; nothing is spread from the row. */
export function toStaffRow(row: Row): StaffQueueRow {
  const employer = findPilotEmployer(row.employerCode);
  const status = row.conciergeStatus ?? 'SUBMITTED';
  return {
    id: row.id,
    status,
    isTest: row.isTest,
    submittedAt: (row.conciergeSubmittedAt ?? row.createdAt).toISOString(),
    planner: {
      firstName: row.user?.firstName ?? '',
      lastName: row.user?.lastName ?? '',
      employer: employer ? pilotEmployerLabel(employer) : null,
      role: row.user?.dischargePlannerProfile?.title ?? null,
    },
    careLevel: row.careLevel,
    region: pilotLabel(PILOT_REGIONS, row.region),
    timeline: pilotLabel(PILOT_TIMELINES, row.timeline),
    payer: pilotLabel(PILOT_PAYER_OPTIONS, row.payerOption),
    needs: row.needs.map((n) => pilotLabel(PILOT_NEEDS, n)).filter((n): n is string => !!n),
    draft: readDraft(row.searchResults),
    canEdit: STAFF_WORKABLE_STATUSES.includes(status),
  };
}

export async function listPilotQueue(): Promise<StaffQueueRow[]> {
  const rows = await prisma.placementSearch.findMany({ where: QUEUE_WHERE, select: ROW_SELECT, orderBy: { createdAt: 'desc' }, take: 100 });
  return rows.filter(isStaffVisible).map(toStaffRow);
}

async function loadVisible(id: string): Promise<Row | null> {
  const row = await prisma.placementSearch.findFirst({ where: { id, ...QUEUE_WHERE }, select: ROW_SELECT });
  return row && isStaffVisible(row) ? row : null;
}

/** One request, or null (→ 404) when it is not a clean pilot request. Each view is written to the audit log. */
export async function getPilotRequest(id: string, actor: StaffActor): Promise<StaffQueueRow | null> {
  const row = await loadVisible(id);
  if (!row) return null;
  await createAuditLog({
    userId: actor.id,
    action: AuditAction.READ,
    resourceType: 'PlacementSearch',
    resourceId: id,
    description: 'Pilot request opened from the staff queue',
    metadata: { role: actor.role },
  }).catch(() => undefined);
  return toStaffRow(row);
}

export type StaffActionResult = { ok: true; request: StaffQueueRow } | { ok: false; status: 404 | 409 | 400; error: string };

/** SUBMITTED → MATCHING ("someone is working on this"). Sends nothing. */
export async function markPilotMatching(id: string, actor: StaffActor): Promise<StaffActionResult> {
  const row = await loadVisible(id);
  if (!row) return { ok: false, status: 404, error: 'Request not found' };
  if (row.conciergeStatus !== 'SUBMITTED') return { ok: false, status: 409, error: 'This request is already being worked on or finished.' };
  await prisma.$transaction(async (tx) => {
    await tx.placementSearch.update({ where: { id }, data: { conciergeStatus: 'MATCHING' } });
    await recordEvent(tx, {
      entityType: 'PLACEMENT_SEARCH', entityId: id, eventType: 'status.changed', field: 'conciergeStatus',
      oldValue: { status: 'SUBMITTED' }, newValue: { status: 'MATCHING' },
      // EventSource has no STAFF value (adding one needs a migration): back-office lane, actor role says who.
      source: 'ADMIN', actor: { userId: actor.id, role: actor.role },
    });
  });
  await createAuditLog({
    userId: actor.id, action: AuditAction.UPDATE, resourceType: 'PlacementSearch', resourceId: id,
    description: 'Pilot request marked as matching from the staff queue', metadata: { role: actor.role, from: 'SUBMITTED', to: 'MATCHING' },
  }).catch(() => undefined);
  const after = await loadVisible(id);
  return after ? { ok: true, request: toStaffRow(after) } : { ok: false, status: 404, error: 'Request not found' };
}

/**
 * Save the draft shortlist: public directory homes only (ACTIVE, not demo), by id, in the given order.
 * Stored under searchResults.staffDraft. The planner-facing shortlist (curatedHomes), the request's
 * "shortlist ready" status, facility responses and every email are untouched.
 */
export async function savePilotDraft(id: string, homeIds: string[], actor: StaffActor): Promise<StaffActionResult> {
  const ids = [...new Set(homeIds)];
  if (ids.length > STAFF_DRAFT_MAX_HOMES) return { ok: false, status: 400, error: `A draft holds at most ${STAFF_DRAFT_MAX_HOMES} homes.` };
  const row = await loadVisible(id);
  if (!row) return { ok: false, status: 404, error: 'Request not found' };
  const status = row.conciergeStatus ?? '';
  if (!STAFF_WORKABLE_STATUSES.includes(status)) return { ok: false, status: 409, error: 'This request can no longer be changed here.' };

  const homes = ids.length
    ? await prisma.assistedLivingHome.findMany({
        where: { id: { in: ids }, status: 'ACTIVE', isDemo: false },
        select: { id: true, name: true, address: { select: { street: true, city: true, state: true, zipCode: true } } },
      })
    : [];
  if (homes.length !== ids.length) return { ok: false, status: 400, error: 'One of the homes is not in the public directory.' };
  const byId = new Map(homes.map((h) => [h.id, h]));
  const draft: StaffDraftHome[] = ids.map((homeId) => {
    const h = byId.get(homeId)!;
    const a = h.address;
    return { homeId, name: h.name, address: a ? `${a.street}, ${a.city}, ${a.state} ${a.zipCode}` : '' };
  });

  const before = readDraft(row.searchResults).length;
  await prisma.$transaction(async (tx) => {
    await tx.placementSearch.update({
      where: { id },
      data: {
        searchResults: {
          ...((row.searchResults as Prisma.JsonObject | null) ?? {}),
          staffDraft: { homes: draft, savedAt: new Date().toISOString(), savedByUserId: actor.id },
        } as Prisma.InputJsonValue,
        ...(status === 'SUBMITTED' ? { conciergeStatus: 'MATCHING' } : {}),
      },
    });
    if (status === 'SUBMITTED') {
      await recordEvent(tx, {
        entityType: 'PLACEMENT_SEARCH', entityId: id, eventType: 'status.changed', field: 'conciergeStatus',
        oldValue: { status: 'SUBMITTED' }, newValue: { status: 'MATCHING' },
        source: 'ADMIN', actor: { userId: actor.id, role: actor.role },
      });
    }
    await recordEvent(tx, {
      entityType: 'PLACEMENT_SEARCH', entityId: id, eventType: 'draft_shortlist.saved', field: 'searchResults',
      oldValue: { count: before }, newValue: { count: draft.length },
      source: 'ADMIN', actor: { userId: actor.id, role: actor.role },
    });
  });
  await createAuditLog({
    userId: actor.id, action: AuditAction.UPDATE, resourceType: 'PlacementSearch', resourceId: id,
    description: 'Draft shortlist saved from the staff queue', metadata: { role: actor.role, homeIds: ids },
  }).catch(() => undefined);
  const after = await loadVisible(id);
  return after ? { ok: true, request: toStaffRow(after) } : { ok: false, status: 404, error: 'Request not found' };
}

export type StaffHomeHit = { homeId: string; name: string; address: string; availability: string };

/** Public directory search for the draft: name or city. Listing facts only; no contact details. */
export async function searchDirectoryHomes(q: string): Promise<StaffHomeHit[]> {
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return [];
  const homes = await prisma.assistedLivingHome.findMany({
    where: {
      status: 'ACTIVE', isDemo: false,
      OR: [{ name: { contains: term, mode: 'insensitive' } }, { address: { city: { contains: term, mode: 'insensitive' } } }],
    },
    select: {
      id: true, name: true, availabilityCount: true, availabilityVerifiedAt: true, availabilitySource: true,
      address: { select: { street: true, city: true, state: true, zipCode: true } },
    },
    orderBy: { name: 'asc' },
    take: 10,
  });
  return homes.map((h) => ({
    homeId: h.id,
    name: h.name,
    address: h.address ? `${h.address.street}, ${h.address.city}, ${h.address.state} ${h.address.zipCode}` : '',
    // Never a prompt to contact the home: the queue does not contact homes or record availability.
    availability: availabilityView(h).fresh ? availabilityView(h).label : 'Openings not confirmed',
  }));
}
