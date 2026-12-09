/**
 * Planner pilot (step 2a): the fixed lists behind the public request form.
 * Everything is a code from a fixed list; there is no free-text option anywhere.
 */
import fs from 'fs';
import path from 'path';
import { CareLevel, FacilityDeclineReason, PayerSource } from '@prisma/client';
import {
  PILOT_EMPLOYERS, PILOT_EMPLOYER_NOT_LISTED_CODE, findPilotEmployer, isPilotEmployerCode, pilotEmployerLabel, pilotEmployerOptions,
} from '@/lib/pilot/employers';
import {
  PILOT_CARE_LEVELS, PILOT_JOB_ROLES, PILOT_NEEDS, PILOT_PAYER_OPTIONS, PILOT_REGIONS, PILOT_TIMELINES,
  isPilotCareLevel, isPilotJobRole, isPilotNeed, isPilotNeedList, isPilotPayerOption, isPilotRegion, isPilotTimeline,
  pilotLabel, pilotPayerToPayerSource,
} from '@/lib/pilot/options';
import { deriveFeeLane } from '@/lib/payer/payer-source';

const CODE_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UPPER_CODE_RE = /^[A-Z][A-Z0-9_]*$/;

describe('employer list (v1)', () => {
  const groups = PILOT_EMPLOYERS.map((e) => e.group);
  const facilities = PILOT_EMPLOYERS.filter((e) => e.group === 'NURSING_FACILITY');

  it('has 6 hospital systems, 64 nursing facilities and one "Not listed"', () => {
    expect(groups.filter((g) => g === 'HOSPITAL_SYSTEM')).toHaveLength(6);
    expect(facilities).toHaveLength(64);
    expect(groups.filter((g) => g === 'NOT_LISTED')).toHaveLength(1);
    expect(PILOT_EMPLOYERS).toHaveLength(71);
  });

  it('order: hospital systems first, then facilities, then "Not listed" last', () => {
    const rank = { HOSPITAL_SYSTEM: 0, NURSING_FACILITY: 1, NOT_LISTED: 2 } as const;
    const ranks = groups.map((g) => rank[g]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    const last = PILOT_EMPLOYERS[PILOT_EMPLOYERS.length - 1]!;
    expect(last).toMatchObject({ code: PILOT_EMPLOYER_NOT_LISTED_CODE, name: 'Not listed' });
    expect(PILOT_EMPLOYERS[0]!.name).toBe('Cleveland Clinic');
  });

  it('facilities are A–Z by name (case-insensitive)', () => {
    const names = facilities.map((e) => e.name.toLowerCase());
    expect(names).toEqual([...names].sort());
  });

  it('codes are unique, stable-looking slugs; names and dropdown labels are unique', () => {
    const codes = PILOT_EMPLOYERS.map((e) => e.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(c).toMatch(CODE_RE);
    const names = PILOT_EMPLOYERS.map((e) => e.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    const labels = pilotEmployerOptions().map((o) => o.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('every facility has a reference city; the city shows only where flagged', () => {
    for (const e of facilities) expect(e.city).toBeTruthy();
    expect(pilotEmployerLabel(findPilotEmployer('nf-euclid-beach-healthcare')!)).toBe('Euclid Beach Healthcare (Cleveland)');
    expect(pilotEmployerLabel(findPilotEmployer('nf-rae-ann-suburban')!)).toBe('Rae Ann Suburban');
    expect(pilotEmployerLabel(findPilotEmployer('nf-altenheim')!)).toBe('Altenheim');
    // Founder decision 12/09: the city shows only for the two Euclid Beach homes.
    expect(PILOT_EMPLOYERS.filter((e) => e.showCity).map((e) => e.name)).toEqual([
      'Euclid Beach Healthcare', 'Gardens of Euclid Beach',
    ]);
    for (const e of PILOT_EMPLOYERS.filter((x) => x.group !== 'NURSING_FACILITY')) expect(e.showCity).toBeUndefined();
  });

  it('validation accepts only offered codes: no free text, no "other" entry, no near-misses', () => {
    expect(isPilotEmployerCode('hs-cleveland-clinic')).toBe(true);
    expect(isPilotEmployerCode(PILOT_EMPLOYER_NOT_LISTED_CODE)).toBe(true);
    for (const bad of ['Cleveland Clinic', 'HS-CLEVELAND-CLINIC', ' hs-cleveland-clinic', 'other', 'Some Other Hospital', '', null, undefined, 7, {}, ['hs-cleveland-clinic']]) {
      expect(isPilotEmployerCode(bad)).toBe(false);
    }
    // "Not listed" is the only catch-all, and nothing in the data invites typed input.
    const catchAll = PILOT_EMPLOYERS.filter((e) => /\b(other|not listed|specify|please enter)\b/i.test(e.name));
    expect(catchAll.map((e) => e.code)).toEqual([PILOT_EMPLOYER_NOT_LISTED_CODE]);
  });

  it('the data file has no people or contact details (public repo)', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/lib/pilot/employers.ts'), 'utf8');
    expect(src).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i); // no email addresses
    expect(src).not.toMatch(/\d{3}[-.\s]\d{3}[-.\s]\d{4}/); // no phone numbers
  });
});

describe('fixed option lists', () => {
  const lists = { PILOT_CARE_LEVELS, PILOT_PAYER_OPTIONS, PILOT_REGIONS, PILOT_TIMELINES, PILOT_NEEDS, PILOT_JOB_ROLES };

  it.each(Object.entries(lists))('%s: unique UPPER_SNAKE codes and unique non-empty labels', (_name, list) => {
    const codes = list.map((o) => o.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(c).toMatch(UPPER_CODE_RE);
    const labels = list.map((o) => o.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const l of labels) expect(l.trim().length).toBeGreaterThan(0);
  });

  it('care levels mirror the Prisma CareLevel enum exactly', () => {
    expect(PILOT_CARE_LEVELS.map((o) => o.code).sort()).toEqual(Object.values(CareLevel).sort());
  });

  it('payer options are the five approved lanes and map onto PayerSource without touching the fee-lane mapping', () => {
    expect(PILOT_PAYER_OPTIONS.map((o) => o.code)).toEqual(['PRIVATE_PAY', 'MEDICAID_WAIVER', 'MEDICAID_PENDING', 'VA', 'NOT_SURE']);
    const sources = Object.values(PayerSource) as string[];
    for (const o of PILOT_PAYER_OPTIONS) {
      const mapped = pilotPayerToPayerSource(o.code);
      if (mapped !== null) expect(sources).toContain(mapped);
    }
    expect(pilotPayerToPayerSource('PRIVATE_PAY')).toBe('PRIVATE_FUNDS');
    expect(pilotPayerToPayerSource('VA')).toBe('VA_BENEFITS');
    // Medicaid-pending has no PayerSource value: it must never land in the fee-eligible lane.
    expect(pilotPayerToPayerSource('MEDICAID_PENDING')).toBeNull();
    expect(deriveFeeLane(pilotPayerToPayerSource('MEDICAID_PENDING'))).toBe('UNKNOWN');
    for (const o of ['MEDICAID_WAIVER', 'VA'] as const) expect(deriveFeeLane(pilotPayerToPayerSource(o))).toBe('FREE_LANE');
  });

  it('regions are the nine approved choices; timeline is this week / two weeks / 30 days', () => {
    expect(PILOT_REGIONS.map((o) => o.label)).toEqual([
      'Cleveland (city)', 'East suburbs', 'West suburbs', 'South suburbs',
      'Lake County', 'Lorain County', 'Medina County', 'Summit County (Akron)', 'Geauga County',
    ]);
    expect(PILOT_TIMELINES.map((o) => o.code)).toEqual(['THIS_WEEK', 'TWO_WEEKS', 'THIRTY_DAYS']);
  });

  it('needs = every facility acuity decline reason, plus memory care', () => {
    const acuity = Object.values(FacilityDeclineReason).filter((r) => r.startsWith('ACUITY_')).map((r) => r.replace('ACUITY_', ''));
    expect(PILOT_NEEDS.map((o) => o.code)).toEqual([...acuity, 'MEMORY_CARE']);
    expect(PILOT_NEEDS).toHaveLength(8);
  });

  it('job roles are the five approved choices ("Other role" is a fixed choice, not a text box)', () => {
    expect(PILOT_JOB_ROLES.map((o) => o.label)).toEqual(['Social worker', 'Discharge planner', 'Case manager (RN)', 'Case manager (non-RN)', 'Other role']);
  });

  it('guards accept only exact codes: labels, lower case, free text and non-strings are rejected', () => {
    expect(isPilotCareLevel('ASSISTED')).toBe(true);
    expect(isPilotPayerOption('MEDICAID_PENDING')).toBe(true);
    expect(isPilotRegion('EAST_SUBURBS')).toBe(true);
    expect(isPilotTimeline('THIS_WEEK')).toBe(true);
    expect(isPilotNeed('OXYGEN')).toBe(true);
    expect(isPilotJobRole('OTHER')).toBe(true);
    for (const g of [isPilotCareLevel, isPilotPayerOption, isPilotRegion, isPilotTimeline, isPilotNeed, isPilotJobRole]) {
      for (const bad of ['assisted', 'Assisted living', 'Mrs. Smith, 82, needs oxygen', '44124', '', null, undefined, 1, {}, ['OXYGEN']]) {
        expect(g(bad)).toBe(false);
      }
    }
  });

  it('a needs list is valid only when every entry is a known code and none repeats', () => {
    expect(isPilotNeedList([])).toBe(true);
    expect(isPilotNeedList(['OXYGEN', 'INSULIN', 'MEMORY_CARE'])).toBe(true);
    expect(isPilotNeedList(['OXYGEN', 'OXYGEN'])).toBe(false);
    expect(isPilotNeedList(['OXYGEN', 'falls at night'])).toBe(false);
    expect(isPilotNeedList('OXYGEN')).toBe(false);
    expect(isPilotNeedList(null)).toBe(false);
  });

  it('pilotLabel returns the label for a stored code and null for anything else', () => {
    expect(pilotLabel(PILOT_REGIONS, 'SUMMIT_COUNTY')).toBe('Summit County (Akron)');
    expect(pilotLabel(PILOT_REGIONS, 'nowhere')).toBeNull();
  });
});

describe('schema + migration', () => {
  const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
  const sql = fs.readFileSync(path.join(process.cwd(), 'prisma/migrations/20261209000000_pilot_request_fields/migration.sql'), 'utf8');

  it('PlacementSearch has the five pilot fields, all optional', () => {
    const model = schema.slice(schema.indexOf('model PlacementSearch {'), schema.indexOf('model ', schema.indexOf('model PlacementSearch {') + 10));
    for (const f of ['region', 'timeline', 'payerOption', 'employerCode']) expect(model).toMatch(new RegExp(`\\n\\s+${f}\\s+String\\?`));
    expect(model).toMatch(/\n\s+needs\s+String\[\]\s+@default\(\[\]\)/);
  });

  it('the migration only adds columns: nothing dropped, altered, renamed or made required', () => {
    const statements = sql.split('\n').filter((l) => l.trim() && !l.trim().startsWith('--'));
    expect(statements).toHaveLength(5);
    for (const s of statements) expect(s).toMatch(/^ALTER TABLE "PlacementSearch" ADD COLUMN "(region|timeline|needs|payerOption|employerCode)" TEXT(\[\] DEFAULT ARRAY\[\]::TEXT\[\])?;$/);
    expect(sql).not.toMatch(/\b(DROP|RENAME|NOT NULL|DELETE|UPDATE|TRUNCATE)\b/);
  });
});
