/**
 * Planner pilot — employer dropdown (v1, 2026-12-09).
 *
 * FIXED VALUES ONLY: the public request form offers exactly these choices; there
 * is no free-text employer field ("Not listed" has no text box), so nothing about
 * a patient can be typed here.
 *
 * Order is part of the contract (tested): hospital systems first, then nursing
 * facilities A–Z by name, then "Not listed".
 *
 * To extend (v2): add a row in the right group, keeping facilities A–Z. `code` is
 * stored on requests, so NEVER change or reuse a code once shipped; to retire an
 * entry set `retired: true` instead of deleting it. `city` is reference data; it
 * is shown in the dropdown only when `showCity` is set (names that would
 * otherwise look alike).
 */

export type PilotEmployerGroup = 'HOSPITAL_SYSTEM' | 'NURSING_FACILITY' | 'NOT_LISTED';

export interface PilotEmployer {
  /** Stable identifier stored on the request. Never change or reuse. */
  code: string;
  name: string;
  group: PilotEmployerGroup;
  /** Reference only (facilities). */
  city?: string;
  /** Show "(city)" in the dropdown label: only for look-alike names. */
  showCity?: boolean;
  /** Kept so old requests still resolve, but no longer offered. */
  retired?: boolean;
}

export const PILOT_EMPLOYER_NOT_LISTED_CODE = 'not-listed';

const HOSPITAL_SYSTEMS: PilotEmployer[] = [
  { code: 'hs-cleveland-clinic', name: 'Cleveland Clinic', group: 'HOSPITAL_SYSTEM' },
  { code: 'hs-university-hospitals', name: 'University Hospitals', group: 'HOSPITAL_SYSTEM' },
  { code: 'hs-the-metrohealth-system', name: 'The MetroHealth System', group: 'HOSPITAL_SYSTEM' },
  { code: 'hs-southwest-general-health-center', name: 'Southwest General Health Center', group: 'HOSPITAL_SYSTEM' },
  { code: 'hs-summa-health', name: 'Summa Health', group: 'HOSPITAL_SYSTEM' },
  { code: 'hs-va-northeast-ohio-healthcare-system', name: 'VA Northeast Ohio Healthcare System', group: 'HOSPITAL_SYSTEM' },
];

const NURSING_FACILITIES: PilotEmployer[] = [
  { code: 'nf-algart-health-care', name: 'Algart Health Care', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-altenheim', name: 'Altenheim', group: 'NURSING_FACILITY', city: 'Strongsville' },
  { code: 'nf-aristocrat-berea-healthcare-and-rehabilitation', name: 'Aristocrat Berea Healthcare and Rehabilitation', group: 'NURSING_FACILITY', city: 'Berea' },
  { code: 'nf-aristos-nursing-and-rehabilitation', name: 'Aristos Nursing and Rehabilitation', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-avenue-care-and-rehabilitation-center', name: 'Avenue Care and Rehabilitation Center', group: 'NURSING_FACILITY', city: 'Warrensville Heights' },
  { code: 'nf-beachwood-pointe-care-center', name: 'Beachwood Pointe Care Center', group: 'NURSING_FACILITY', city: 'Beachwood' },
  { code: 'nf-broadview-multi-care-center', name: 'Broadview Multi Care Center', group: 'NURSING_FACILITY', city: 'Parma' },
  { code: 'nf-broadway-care-center-of-maple-heights', name: 'Broadway Care Center of Maple Heights', group: 'NURSING_FACILITY', city: 'Maple Heights' },
  { code: 'nf-candlewood-healthcare-and-rehabilitation', name: 'Candlewood Healthcare and Rehabilitation', group: 'NURSING_FACILITY', city: 'East Cleveland' },
  { code: 'nf-cedarwood-plaza', name: 'Cedarwood Plaza', group: 'NURSING_FACILITY', city: 'Cleveland Heights' },
  { code: 'nf-cityview-healthcare-and-rehabilitation', name: 'Cityview Healthcare and Rehabilitation', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-crawford-manor-healthcare-center', name: 'Crawford Manor Healthcare Center', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-diplomat-healthcare', name: 'Diplomat Healthcare', group: 'NURSING_FACILITY', city: 'North Royalton' },
  { code: 'nf-eastbrook-healthcare-center', name: 'Eastbrook Healthcare Center', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-eliza-bryant-center', name: 'Eliza Bryant Center', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-eliza-jennings-home', name: 'Eliza Jennings Home', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-euclid-beach-healthcare', name: 'Euclid Beach Healthcare', group: 'NURSING_FACILITY', city: 'Cleveland', showCity: true },
  { code: 'nf-falling-water-healthcare-center', name: 'Falling Water Healthcare Center', group: 'NURSING_FACILITY', city: 'Strongsville' },
  { code: 'nf-franklin-plaza-extended-care', name: 'Franklin Plaza Extended Care', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-gardens-of-euclid-beach', name: 'Gardens of Euclid Beach', group: 'NURSING_FACILITY', city: 'Cleveland', showCity: true },
  { code: 'nf-gateway-health-care-center', name: 'Gateway Health Care Center', group: 'NURSING_FACILITY', city: 'Euclid' },
  { code: 'nf-greenbrier-health-center', name: 'Greenbrier Health Center', group: 'NURSING_FACILITY', city: 'Parma Heights' },
  { code: 'nf-harvard-gardens-rehabilitation-care-center', name: 'Harvard Gardens Rehabilitation & Care Center', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-heights-rehabilitation-and-healthcare-center', name: 'Heights Rehabilitation and Healthcare Center', group: 'NURSING_FACILITY', city: 'Broadview Heights', showCity: true },
  { code: 'nf-heritage-health-care-center', name: 'Heritage Health Care Center', group: 'NURSING_FACILITY', city: 'Oakwood Village' },
  { code: 'nf-hillside-plaza', name: 'Hillside Plaza', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-huntington-woods-care-rehab-center', name: 'Huntington Woods Care & Rehab Center', group: 'NURSING_FACILITY', city: 'Westlake' },
  { code: 'nf-judson-park', name: 'Judson Park', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-larchwood-care', name: 'Larchwood Care', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-life-care-center-of-westlake', name: 'Life Care Center of Westlake', group: 'NURSING_FACILITY', city: 'Westlake' },
  { code: 'nf-luther-house', name: 'Luther House', group: 'NURSING_FACILITY', city: 'Westlake' },
  { code: 'nf-manorcare-health-services-parma', name: 'ManorCare Health Services - Parma', group: 'NURSING_FACILITY', city: 'Parma' },
  { code: 'nf-mayfield-heights-healthcare', name: 'Mayfield Heights Healthcare', group: 'NURSING_FACILITY', city: 'Mayfield Heights' },
  { code: 'nf-mount-saint-joseph-rehab-center', name: 'Mount Saint Joseph Rehab Center', group: 'NURSING_FACILITY', city: 'Euclid' },
  { code: 'nf-normandy-manor-of-rocky-river', name: 'Normandy Manor of Rocky River', group: 'NURSING_FACILITY', city: 'Rocky River' },
  { code: 'nf-north-olmsted-healthcare', name: 'North Olmsted Healthcare', group: 'NURSING_FACILITY', city: 'North Olmsted', showCity: true },
  { code: 'nf-northwestern-center', name: 'Northwestern Center', group: 'NURSING_FACILITY', city: 'Berea' },
  { code: 'nf-oneill-healthcare-bay-village', name: 'O\'Neill Healthcare Bay Village', group: 'NURSING_FACILITY', city: 'Bay Village' },
  { code: 'nf-oneill-healthcare-fairview-park', name: 'O\'Neill Healthcare Fairview Park', group: 'NURSING_FACILITY', city: 'Fairview Park' },
  { code: 'nf-oneill-healthcare-lakewood', name: 'O\'Neill Healthcare Lakewood', group: 'NURSING_FACILITY', city: 'Lakewood' },
  { code: 'nf-oneill-healthcare-north-olmsted', name: 'O\'Neill Healthcare North Olmsted', group: 'NURSING_FACILITY', city: 'North Olmsted' },
  { code: 'nf-park-east-care-and-rehab-center', name: 'Park East Care and Rehab Center', group: 'NURSING_FACILITY', city: 'Beachwood' },
  { code: 'nf-parma-care-center', name: 'Parma Care Center', group: 'NURSING_FACILITY', city: 'Parma' },
  { code: 'nf-rae-ann-suburban', name: 'Rae Ann Suburban', group: 'NURSING_FACILITY', city: 'Westlake', showCity: true },
  { code: 'nf-rae-ann-westlake', name: 'Rae-Ann Westlake', group: 'NURSING_FACILITY', city: 'Westlake' },
  { code: 'nf-riverview-pointe-care-center', name: 'Riverview Pointe Care Center', group: 'NURSING_FACILITY', city: 'Olmsted Falls' },
  { code: 'nf-rocky-river-gardens-rehab-and-nursing-center', name: 'Rocky River Gardens Rehab and Nursing Center', group: 'NURSING_FACILITY', city: 'Cleveland', showCity: true },
  { code: 'nf-royal-oak-nursing-rehab-center', name: 'Royal Oak Nursing & Rehab Center', group: 'NURSING_FACILITY', city: 'Middleburg Heights' },
  { code: 'nf-seven-hills-health-rehab-center', name: 'Seven Hills Health & Rehab Center', group: 'NURSING_FACILITY', city: 'Seven Hills' },
  { code: 'nf-singleton-health-care-center', name: 'Singleton Health Care Center', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-slovene-home-for-the-aged', name: 'Slovene Home for the Aged', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-solon-pointe-at-emerald-ridge', name: 'Solon Pointe at Emerald Ridge', group: 'NURSING_FACILITY', city: 'Solon' },
  { code: 'nf-st-augustine-manor', name: 'St Augustine Manor', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-suburban-healthcare-and-rehabilitation', name: 'Suburban Healthcare and Rehabilitation', group: 'NURSING_FACILITY', city: 'North Randall', showCity: true },
  { code: 'nf-the-gardens-of-fairfax-health-care-center', name: 'The Gardens of Fairfax Health Care Center', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-the-greens-care-and-rehabilitation', name: 'The Greens Care and Rehabilitation', group: 'NURSING_FACILITY', city: 'Lyndhurst' },
  { code: 'nf-the-montefiore-home', name: 'The Montefiore Home', group: 'NURSING_FACILITY', city: 'Beachwood' },
  { code: 'nf-the-pavilion-rehabilitation-and-nursing-center', name: 'The Pavilion Rehabilitation and Nursing Center', group: 'NURSING_FACILITY', city: 'North Royalton' },
  { code: 'nf-the-village-at-marymount', name: 'The Village at Marymount', group: 'NURSING_FACILITY', city: 'Garfield Heights' },
  { code: 'nf-walton-manor-health-care-center', name: 'Walton Manor Health Care Center', group: 'NURSING_FACILITY', city: 'Walton Hills' },
  { code: 'nf-westbrook-place-rehabilitation-and-nursing-center', name: 'Westbrook Place Rehabilitation and Nursing Center', group: 'NURSING_FACILITY', city: 'Westlake' },
  { code: 'nf-westpark-healthcare-campus', name: 'Westpark Healthcare Campus', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-willow-park-convalescent-home', name: 'Willow Park Convalescent Home', group: 'NURSING_FACILITY', city: 'Cleveland' },
  { code: 'nf-willows-health-and-rehab-center', name: 'Willows Health and Rehab Center', group: 'NURSING_FACILITY', city: 'Euclid' },
];

const NOT_LISTED: PilotEmployer = { code: PILOT_EMPLOYER_NOT_LISTED_CODE, name: 'Not listed', group: 'NOT_LISTED' };

/** Every employer ever defined, in display order (includes retired entries). */
export const PILOT_EMPLOYERS: readonly PilotEmployer[] = [...HOSPITAL_SYSTEMS, ...NURSING_FACILITIES, NOT_LISTED];

const BY_CODE = new Map(PILOT_EMPLOYERS.map((e) => [e.code, e]));

/** Dropdown label: the name, plus "(city)" only where flagged. */
export function pilotEmployerLabel(e: PilotEmployer): string {
  return e.showCity && e.city ? `${e.name} (${e.city})` : e.name;
}

/** The choices the form offers, in order (retired entries left out). */
export function pilotEmployerOptions(): Array<{ code: string; label: string; group: PilotEmployerGroup }> {
  return PILOT_EMPLOYERS.filter((e) => !e.retired).map((e) => ({ code: e.code, label: pilotEmployerLabel(e), group: e.group }));
}

/** Look up any code ever issued (retired included), e.g. to display an old request. */
export function findPilotEmployer(code: unknown): PilotEmployer | null {
  return typeof code === 'string' ? BY_CODE.get(code) ?? null : null;
}

/** True only for a code the form currently offers. Use this to validate a submission. */
export function isPilotEmployerCode(code: unknown): code is string {
  const e = findPilotEmployer(code);
  return !!e && !e.retired;
}
