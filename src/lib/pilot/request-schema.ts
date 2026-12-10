/**
 * Planner pilot — the ONLY shape POST /api/pilot/request accepts.
 *
 * NO PATIENT-IDENTIFYING INPUT. Three typed fields exist and all three describe
 * the planner (first name, last name, work email), each with a length limit and
 * a character allowlist. Everything else is a code from a fixed list
 * (options.ts / employers.ts). `.strict()` rejects any other key, so a note,
 * a ZIP, a phone number or an attachment cannot be sent even by hand.
 */
import { z } from 'zod';
import { isPilotEmployerCode } from './employers';
import {
  PILOT_NEEDS,
  isPilotCareLevel,
  isPilotJobRole,
  isPilotNeed,
  isPilotPayerOption,
  isPilotRegion,
  isPilotTimeline,
  type PilotCareLevel,
  type PilotJobRole,
  type PilotNeed,
  type PilotPayerOption,
  type PilotRegion,
  type PilotTimeline,
} from './options';

export const PILOT_NAME_MAX = 40;
export const PILOT_EMAIL_MAX = 120;
/** Honeypot: hidden from people, filled by bots. Must be empty. */
export const PILOT_HONEYPOT_FIELD = 'company_url';

/** Letters (any language), then letters / space / hyphen / apostrophe / period. No digits. */
const NAME_RE = /^\p{L}[\p{L} .'’-]*$/u;
/** Lower-cased before the check. Plus-tags are allowed (test addresses use them). */
const EMAIL_RE = /^[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,24}$/;

const personName = z
  .string()
  .transform((s) => s.trim().replace(/ {2,}/g, ' '))
  .pipe(z.string().min(1).max(PILOT_NAME_MAX).regex(NAME_RE));

const workEmail = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.string().min(6).max(PILOT_EMAIL_MAX).regex(EMAIL_RE).refine((s) => !s.includes('..')));

const code = <T extends string>(is: (v: unknown) => v is T) => z.string().max(64).refine(is) as unknown as z.ZodType<T>;

export const pilotRequestSchema = z
  .object({
    firstName: personName,
    lastName: personName,
    email: workEmail,
    jobRole: code<PilotJobRole>(isPilotJobRole),
    employerCode: z.string().max(80).refine(isPilotEmployerCode),
    careLevel: code<PilotCareLevel>(isPilotCareLevel),
    payerOption: code<PilotPayerOption>(isPilotPayerOption),
    region: code<PilotRegion>(isPilotRegion),
    timeline: code<PilotTimeline>(isPilotTimeline),
    needs: z
      .array(z.string().max(64).refine(isPilotNeed) as unknown as z.ZodType<PilotNeed>)
      .max(PILOT_NEEDS.length)
      .refine((a) => new Set(a).size === a.length)
      .default([]),
    renderToken: z.string().max(100),
    [PILOT_HONEYPOT_FIELD]: z.string().max(200).optional(),
  })
  .strict();

export type PilotRequestInput = z.infer<typeof pilotRequestSchema>;
