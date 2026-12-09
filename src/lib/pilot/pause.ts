/**
 * Planner pilot — the pause switch for the public request form.
 *
 * Stored as one SystemSettings row (no env var, so pausing never needs a Render
 * change). FAIL CLOSED: the form is open ONLY when the row exists and its value
 * is exactly `false`. A missing row, any other value, or a database error all
 * read as paused. Default: paused, until the one-time sign-in link ships.
 */
import { prisma } from '@/lib/prisma';
import { AuditAction } from '@prisma/client';
import { createAuditLog } from '@/lib/audit';

export const PILOT_PAUSE_KEY = 'pilot.requestsPaused';
const CATEGORY = 'pilot';

type SettingsReader = { systemSettings: { findUnique: (args: { where: { key: string } }) => Promise<{ value: unknown } | null> } };

export async function isPilotPaused(db: SettingsReader = prisma as unknown as SettingsReader): Promise<boolean> {
  try {
    const row = await db.systemSettings.findUnique({ where: { key: PILOT_PAUSE_KEY } });
    return !(row && row.value === false);
  } catch {
    return true;
  }
}

/** Sets the switch and writes an audit-log entry naming who did it. Returns the previous and new state. */
export async function setPilotPaused(paused: boolean, actor: { userId: string }): Promise<{ was: boolean; paused: boolean }> {
  const was = await isPilotPaused();
  await prisma.systemSettings.upsert({
    where: { key: PILOT_PAUSE_KEY },
    create: { key: PILOT_PAUSE_KEY, value: paused, category: CATEGORY, description: 'Planner pilot: public request form paused' },
    update: { value: paused },
  });
  await createAuditLog({
    userId: actor.userId,
    action: AuditAction.UPDATE,
    resourceType: 'SystemSettings',
    resourceId: PILOT_PAUSE_KEY,
    description: `Planner pilot request form ${paused ? 'paused' : 'opened'}`,
    metadata: { from: was, to: paused },
  });
  return { was, paused };
}
