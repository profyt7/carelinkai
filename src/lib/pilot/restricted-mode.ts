/**
 * Planner pilot — restricted pilot mode.
 *
 * One SystemSettings row (no env var, so switching it never needs a Render change).
 * While it is ON the product is narrowed to the free planner pilot:
 *   - the older signed-in planner portal (free-text AI search, patient intake, case
 *     lists, analytics) refuses every request on the server;
 *   - Family Concierge takes no new requests and sends no payment link or reminder,
 *     configured or pasted. One thing still runs for existing orders: an unpaid order
 *     expires 14 days after its payment link went out (an admin can reopen it);
 *   - a discharge planner cannot self-register (planners come in through /request);
 *   - the homepage hides the paused offers.
 * Nothing is deleted: existing rows stay, and turning the mode OFF restores all of it.
 *
 * ON only when the row exists and its value is exactly `true`. A missing row reads as
 * OFF, so shipping this code changes nothing until an admin turns the mode on. A
 * database error reads as ON (fail closed).
 */
import { NextResponse } from 'next/server';
import { AuditAction } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { createAuditLog } from '@/lib/audit';

export const RESTRICTED_PILOT_KEY = 'pilot.restrictedMode';
export const RESTRICTED_PILOT_CODE = 'RESTRICTED_PILOT_MODE';
const CATEGORY = 'pilot';

type SettingsReader = { systemSettings: { findUnique: (args: { where: { key: string } }) => Promise<{ value: unknown } | null> } };

export async function isRestrictedPilotMode(db: SettingsReader = prisma as unknown as SettingsReader): Promise<boolean> {
  try {
    const row = await db.systemSettings.findUnique({ where: { key: RESTRICTED_PILOT_KEY } });
    return row?.value === true;
  } catch {
    return true;
  }
}

/** How long a page render may reuse the last answer. API gates never use the cache. */
export const RESTRICTED_PILOT_PAGE_TTL_MS = 30_000;
let pageCache: { at: number; value: boolean } | null = null;

/**
 * For page rendering only (homepage, /concierge): one read per 30 seconds per process,
 * so a busy public page does not query the settings table on every request.
 */
export async function isRestrictedPilotModeForPage(now: number = Date.now()): Promise<boolean> {
  if (pageCache && now - pageCache.at < RESTRICTED_PILOT_PAGE_TTL_MS) return pageCache.value;
  const value = await isRestrictedPilotMode();
  pageCache = { at: now, value };
  return value;
}

/** Test hook, and called after a change so the admin sees it on the next page load. */
export function clearRestrictedPilotPageCache(): void {
  pageCache = null;
}

/** Sets the mode and writes an audit-log entry naming who did it. Returns the previous and new state. */
export async function setRestrictedPilotMode(on: boolean, actor: { userId: string }): Promise<{ was: boolean; restricted: boolean }> {
  const was = await isRestrictedPilotMode();
  await prisma.systemSettings.upsert({
    where: { key: RESTRICTED_PILOT_KEY },
    create: { key: RESTRICTED_PILOT_KEY, value: on, category: CATEGORY, description: 'Planner pilot: restricted pilot mode' },
    update: { value: on },
  });
  clearRestrictedPilotPageCache();
  await createAuditLog({
    userId: actor.userId,
    action: AuditAction.UPDATE,
    resourceType: 'SystemSettings',
    resourceId: RESTRICTED_PILOT_KEY,
    description: `Restricted pilot mode turned ${on ? 'on' : 'off'}`,
    metadata: { from: was, to: on },
  });
  return { was, restricted: on };
}

export type RestrictedFeature = 'planner_portal' | 'family_concierge' | 'planner_signup';

export const RESTRICTED_PILOT_MESSAGES: Record<RestrictedFeature, string> = {
  planner_portal: 'The planner portal is closed during the pilot. Please use the request form at /request.',
  family_concierge: 'Family Concierge is paused and is not taking new requests right now.',
  planner_signup: 'Planner sign-up is closed during the pilot. Please use the request form at /request.',
};

/**
 * Server-side gate. Returns a 403 response while the mode is on, otherwise null.
 * Call it FIRST in a handler, before the session or the body is read, so a closed
 * feature receives and stores nothing.
 */
export async function restrictedPilotResponse(feature: RestrictedFeature): Promise<NextResponse | null> {
  if (!(await isRestrictedPilotMode())) return null;
  return NextResponse.json(
    { error: RESTRICTED_PILOT_MESSAGES[feature], code: RESTRICTED_PILOT_CODE, feature },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}
