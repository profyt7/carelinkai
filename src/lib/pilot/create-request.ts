/**
 * Planner pilot — turns a validated form submit into a queue row.
 *
 * What it writes: (a) a planner account with NO password and status PENDING if
 * the email is new, and (b) one PlacementSearch with source 'pilot_form' and
 * fixed codes only. It never writes patientInfo, intakeZip or any free text
 * about a patient, and it SENDS NOTHING: no email to the planner, no admin
 * alert, no facility contact. (The one-time sign-in link is a later step.)
 *
 * Outcomes `created`, `unconfirmed`, `duplicate` and `ignored` must look identical to the
 * caller, so the form never reveals whether an email already has an account.
 */
import { prisma } from '@/lib/prisma';
import { recordEvent } from '@/lib/events/record-event';
import { isTestContact } from '@/lib/concierge/test-orders';
import { deriveFeeLane } from '@/lib/payer/payer-source';
import { findPilotEmployer, pilotEmployerLabel } from './employers';
import {
  PILOT_CARE_LEVELS,
  PILOT_JOB_ROLES,
  PILOT_PAYER_OPTIONS,
  PILOT_REGIONS,
  PILOT_REQUEST_SOURCE,
  PILOT_TIMELINES,
  pilotLabel,
  pilotPayerToPayerSource,
} from './options';
import { isPilotPaused } from './pause';
import type { PilotRequestInput } from './request-schema';
import { PILOT_MAX_UNCONFIRMED_PER_ACCOUNT, PILOT_UNCONFIRMED_STATUS } from './unconfirmed';

/** New pilot requests accepted in any rolling 7 days, across all planners. Test requests don't count. */
export const PILOT_WEEKLY_CAP = 5;
export const PILOT_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const PILOT_DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Arbitrary constant: serializes cap check + insert so two submits can't both take the last slot. */
const CAP_LOCK_KEY = 74260119;

export type PilotRequestOutcome = 'created' | 'unconfirmed' | 'duplicate' | 'ignored' | 'paused' | 'cap_reached';

export type PilotRequestFields = Omit<PilotRequestInput, 'renderToken' | 'company_url'>;

/** Requests left this week (0 when full). Used by the page to show "full" before anyone fills the form in. */
export async function pilotSlotsLeft(now: Date = new Date()): Promise<number> {
  const used = await prisma.placementSearch.count({
    where: { source: PILOT_REQUEST_SOURCE, isTest: false, conciergeStatus: { not: PILOT_UNCONFIRMED_STATUS }, createdAt: { gte: new Date(now.getTime() - PILOT_WEEK_MS) } },
  });
  return Math.max(0, PILOT_WEEKLY_CAP - used);
}

/** Fixed-label summary line. Built from list labels only; nothing typed by the visitor. */
export function pilotQueryText(i: PilotRequestFields): string {
  return [
    'Planner pilot request',
    pilotLabel(PILOT_CARE_LEVELS, i.careLevel),
    pilotLabel(PILOT_REGIONS, i.region),
    pilotLabel(PILOT_TIMELINES, i.timeline),
    pilotLabel(PILOT_PAYER_OPTIONS, i.payerOption),
  ]
    .filter(Boolean)
    .join(' · ');
}

export async function createPilotRequest(i: PilotRequestFields, now: Date = new Date()): Promise<{ outcome: PilotRequestOutcome }> {
  if (await isPilotPaused()) return { outcome: 'paused' };

  const needs = [...i.needs].sort();
  const careLevelLabel = pilotLabel(PILOT_CARE_LEVELS, i.careLevel);
  const payerSource = pilotPayerToPayerSource(i.payerOption);
  const payerLane = deriveFeeLane(payerSource);
  const isTest = isTestContact({ email: i.email, name: i.firstName });
  const employer = findPilotEmployer(i.employerCode);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CAP_LOCK_KEY}::bigint)`;

    const existing = await tx.user.findUnique({ where: { email: i.email }, select: { id: true, role: true, status: true } });
    // An address that belongs to a non-planner or a closed account gets the same answer and no row:
    // nobody can attach a request to someone else's operator / admin / family account from a public form.
    if (existing && (existing.role !== 'DISCHARGE_PLANNER' || existing.status === 'SUSPENDED' || existing.status === 'DEACTIVATED')) {
      return { outcome: 'ignored' as const };
    }

    if (existing) {
      const same = await tx.placementSearch.findFirst({
        where: {
          userId: existing.id,
          source: PILOT_REQUEST_SOURCE,
          createdAt: { gte: new Date(now.getTime() - PILOT_DUPLICATE_WINDOW_MS) },
          careLevel: careLevelLabel,
          payerOption: i.payerOption,
          region: i.region,
          timeline: i.timeline,
          employerCode: i.employerCode,
          needs: { equals: needs },
        },
        select: { id: true },
      });
      if (same) return { outcome: 'duplicate' as const };
    }

    // An existing planner's email on a public form: nobody has shown they own it. File it as
    // UNCONFIRMED (no cap slot, not actionable) until they confirm through the sign-in link.
    const unconfirmed = Boolean(existing);
    const queueStatus = unconfirmed ? PILOT_UNCONFIRMED_STATUS : 'SUBMITTED';

    if (existing) {
      const pending = await tx.placementSearch.count({
        where: { userId: existing.id, source: PILOT_REQUEST_SOURCE, conciergeStatus: PILOT_UNCONFIRMED_STATUS, createdAt: { gte: new Date(now.getTime() - PILOT_WEEK_MS) } },
      });
      if (pending >= PILOT_MAX_UNCONFIRMED_PER_ACCOUNT) return { outcome: 'ignored' as const };
    } else if (!isTest) {
      const used = await tx.placementSearch.count({
        where: { source: PILOT_REQUEST_SOURCE, isTest: false, conciergeStatus: { not: PILOT_UNCONFIRMED_STATUS }, createdAt: { gte: new Date(now.getTime() - PILOT_WEEK_MS) } },
      });
      if (used >= PILOT_WEEKLY_CAP) return { outcome: 'cap_reached' as const };
    }

    const userId =
      existing?.id ??
      (
        await tx.user.create({
          data: {
            email: i.email,
            firstName: i.firstName,
            lastName: i.lastName,
            passwordHash: null, // no password: cannot sign in until the one-time link ships
            role: 'DISCHARGE_PLANNER',
            status: 'PENDING',
            dischargePlannerProfile: {
              create: {
                organization: employer ? pilotEmployerLabel(employer) : null,
                title: pilotLabel(PILOT_JOB_ROLES, i.jobRole),
              },
            },
          },
          select: { id: true },
        })
      ).id;

    const created = await tx.placementSearch.create({
      data: {
        userId,
        queryText: pilotQueryText(i),
        parsedCriteria: {
          source: PILOT_REQUEST_SOURCE,
          careLevel: i.careLevel,
          payerOption: i.payerOption,
          region: i.region,
          timeline: i.timeline,
          needs,
          employerCode: i.employerCode,
          jobRole: i.jobRole,
        },
        searchResults: { matches: [] },
        status: 'SEARCHING',
        isConcierge: true,
        conciergeStatus: queueStatus,
        conciergeSubmittedAt: unconfirmed ? null : now,
        payerSource,
        payerLane,
        careLevel: careLevelLabel,
        source: PILOT_REQUEST_SOURCE,
        isTest,
        region: i.region,
        timeline: i.timeline,
        needs,
        payerOption: i.payerOption,
        employerCode: i.employerCode,
        // Deliberately absent: patientInfo, intakeZip. This path has no patient field.
      },
      select: { id: true },
    });

    await recordEvent(tx, {
      entityType: 'PLACEMENT_SEARCH',
      entityId: created.id,
      eventType: 'status.changed',
      field: 'conciergeStatus',
      oldValue: null,
      newValue: { status: queueStatus, payerLane, careLevel: careLevelLabel, source: PILOT_REQUEST_SOURCE },
      source: 'DP',
    });

    return { outcome: unconfirmed ? ('unconfirmed' as const) : ('created' as const) };
  });
}
