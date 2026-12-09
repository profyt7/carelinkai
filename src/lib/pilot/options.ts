/**
 * Planner pilot — the fixed choices on the public request form.
 *
 * NO PATIENT-IDENTIFYING INPUT: every value here is a code from a fixed list.
 * The form has no free-text field about the patient, no attachments and no ZIP
 * (region list instead). Codes are stored on requests, so never change or reuse
 * one once shipped; labels can be edited freely.
 */
import type { PayerSource } from '@/lib/payer/payer-source';

export interface PilotOption<C extends string = string> {
  code: C;
  label: string;
}

const codesOf = <C extends string>(list: readonly PilotOption<C>[]) => new Set<string>(list.map((o) => o.code));
const guard = <C extends string>(list: readonly PilotOption<C>[]) => {
  const set = codesOf(list);
  return (v: unknown): v is C => typeof v === 'string' && set.has(v);
};

/** Care level: mirrors the Prisma `CareLevel` enum (tested). */
export const PILOT_CARE_LEVELS = [
  { code: 'INDEPENDENT', label: 'Independent living' },
  { code: 'ASSISTED', label: 'Assisted living' },
  { code: 'MEMORY_CARE', label: 'Memory care' },
  { code: 'SKILLED_NURSING', label: 'Skilled nursing' },
] as const satisfies readonly PilotOption[];
export type PilotCareLevel = (typeof PILOT_CARE_LEVELS)[number]['code'];
export const isPilotCareLevel = guard(PILOT_CARE_LEVELS);

/** Payer lane as the planner sees it. Stored in `PlacementSearch.payerOption`. */
export const PILOT_PAYER_OPTIONS = [
  { code: 'PRIVATE_PAY', label: 'Private pay' },
  { code: 'MEDICAID_WAIVER', label: 'Medicaid waiver' },
  { code: 'MEDICAID_PENDING', label: 'Medicaid-pending' },
  { code: 'VA', label: 'VA' },
  { code: 'NOT_SURE', label: 'Not sure' },
] as const satisfies readonly PilotOption[];
export type PilotPayerOption = (typeof PILOT_PAYER_OPTIONS)[number]['code'];
export const isPilotPayerOption = guard(PILOT_PAYER_OPTIONS);

/**
 * Maps the pilot's payer choice onto the existing `PayerSource` tag.
 * Medicaid-pending has NO PayerSource value, so it maps to null: the
 * attorney-reviewed fee-lane mapping (deriveFeeLane) is untouched and treats
 * null as UNKNOWN, never FEE_ELIGIBLE. Tags only: never gate or rank on this.
 */
export function pilotPayerToPayerSource(option: PilotPayerOption): PayerSource | null {
  switch (option) {
    case 'PRIVATE_PAY': return 'PRIVATE_FUNDS';
    case 'MEDICAID_WAIVER': return 'MEDICAID_WAIVER';
    case 'VA': return 'VA_BENEFITS';
    case 'NOT_SURE': return 'NOT_SURE';
    case 'MEDICAID_PENDING': return null;
  }
}

/** Region list (no ZIP on the form). Covers the six counties the site serves. */
export const PILOT_REGIONS = [
  { code: 'CLEVELAND', label: 'Cleveland (city)' },
  { code: 'EAST_SUBURBS', label: 'East suburbs' },
  { code: 'WEST_SUBURBS', label: 'West suburbs' },
  { code: 'SOUTH_SUBURBS', label: 'South suburbs' },
  { code: 'LAKE_COUNTY', label: 'Lake County' },
  { code: 'LORAIN_COUNTY', label: 'Lorain County' },
  { code: 'MEDINA_COUNTY', label: 'Medina County' },
  { code: 'SUMMIT_COUNTY', label: 'Summit County (Akron)' },
  { code: 'GEAUGA_COUNTY', label: 'Geauga County' },
] as const satisfies readonly PilotOption[];
export type PilotRegion = (typeof PILOT_REGIONS)[number]['code'];
export const isPilotRegion = guard(PILOT_REGIONS);

export const PILOT_TIMELINES = [
  { code: 'THIS_WEEK', label: 'This week' },
  { code: 'TWO_WEEKS', label: 'Within two weeks' },
  { code: 'THIRTY_DAYS', label: 'Within 30 days' },
] as const satisfies readonly PilotOption[];
export type PilotTimeline = (typeof PILOT_TIMELINES)[number]['code'];
export const isPilotTimeline = guard(PILOT_TIMELINES);

/**
 * Needs checklist. The first seven mirror the acuity values of the Prisma
 * `FacilityDeclineReason` enum (ACUITY_<code>; tested), so a planner's needs and a
 * home's decline reasons use the same vocabulary. Memory care is also a care
 * level; it is kept in both lists on purpose (founder decision, 12/09).
 */
export const PILOT_NEEDS = [
  { code: 'TWO_PERSON_ASSIST', label: 'Two-person assist' },
  { code: 'WANDERING', label: 'Wandering' },
  { code: 'OXYGEN', label: 'Oxygen' },
  { code: 'INSULIN', label: 'Insulin' },
  { code: 'BARIATRIC', label: 'Bariatric' },
  { code: 'BEHAVIORAL', label: 'Behavioral' },
  { code: 'HOSPICE', label: 'Hospice' },
  { code: 'MEMORY_CARE', label: 'Memory care' },
] as const satisfies readonly PilotOption[];
export type PilotNeed = (typeof PILOT_NEEDS)[number]['code'];
export const isPilotNeed = guard(PILOT_NEEDS);

/** Valid when every entry is a known need and none repeats. An empty list is fine. */
export function isPilotNeedList(v: unknown): v is PilotNeed[] {
  return Array.isArray(v) && v.every(isPilotNeed) && new Set(v).size === v.length;
}

/** The planner's own job role. "Other role" has no text box. */
export const PILOT_JOB_ROLES = [
  { code: 'SOCIAL_WORKER', label: 'Social worker' },
  { code: 'DISCHARGE_PLANNER', label: 'Discharge planner' },
  { code: 'CASE_MANAGER_RN', label: 'Case manager (RN)' },
  { code: 'CASE_MANAGER_NON_RN', label: 'Case manager (non-RN)' },
  { code: 'OTHER', label: 'Other role' },
] as const satisfies readonly PilotOption[];
export type PilotJobRole = (typeof PILOT_JOB_ROLES)[number]['code'];
export const isPilotJobRole = guard(PILOT_JOB_ROLES);

/** Label for a stored code, or null when the code is unknown. */
export function pilotLabel(list: readonly PilotOption[], code: unknown): string | null {
  return list.find((o) => o.code === code)?.label ?? null;
}

/** `PlacementSearch.source` for requests created by the public pilot form. */
export const PILOT_REQUEST_SOURCE = 'pilot_form';
