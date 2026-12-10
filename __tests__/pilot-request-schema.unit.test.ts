/**
 * Planner pilot (step 2b): what the public request form may send.
 * NO PATIENT INFORMATION: three typed fields about the planner, fixed codes for
 * everything else, and any other key is refused.
 */
import fs from 'fs';
import path from 'path';
import { pilotRequestSchema, PILOT_NAME_MAX, PILOT_EMAIL_MAX } from '@/lib/pilot/request-schema';
import { mintPilotRenderToken, verifyPilotRenderToken, PILOT_MIN_FILL_MS, PILOT_TOKEN_MAX_AGE_MS } from '@/lib/pilot/render-token';

const valid = (extra: Record<string, unknown> = {}) => ({
  firstName: 'Dana',
  lastName: "O'Neil-Smith",
  email: 'Dana.ONeil@Hospital.example',
  jobRole: 'SOCIAL_WORKER',
  employerCode: 'not-listed',
  careLevel: 'ASSISTED',
  payerOption: 'MEDICAID_PENDING',
  region: 'EAST_SUBURBS',
  timeline: 'THIS_WEEK',
  needs: ['OXYGEN', 'INSULIN'],
  renderToken: 'x',
  ...extra,
});
const ok = (v: unknown) => pilotRequestSchema.safeParse(v).success;

describe('pilot request schema', () => {
  it('accepts a valid submit, trims names and lower-cases the email', () => {
    const r = pilotRequestSchema.parse(valid({ firstName: '  Dana  ' }));
    expect(r.firstName).toBe('Dana');
    expect(r.email).toBe('dana.oneil@hospital.example');
  });

  it('needs may be omitted', () => {
    const { needs: _n, ...rest } = valid();
    expect(pilotRequestSchema.parse(rest).needs).toEqual([]);
  });

  it.each(['notes', 'patientName', 'patientInfo', 'dob', 'zip', 'intakeZip', 'phone', 'employerOther', 'message', 'attachment', 'isTest', 'userId'])(
    'refuses the unknown key %s',
    (key) => {
      expect(ok(valid({ [key]: 'anything' }))).toBe(false);
    },
  );

  it.each(['careLevel', 'payerOption', 'region', 'timeline', 'jobRole', 'employerCode'])('refuses free text in %s', (key) => {
    expect(ok(valid({ [key]: 'Mrs Example, room 12' }))).toBe(false);
  });

  it('refuses a need that is not on the list, and repeats', () => {
    expect(ok(valid({ needs: ['OXYGEN', 'has a wound vac'] }))).toBe(false);
    expect(ok(valid({ needs: ['OXYGEN', 'OXYGEN'] }))).toBe(false);
    expect(ok(valid({ needs: 'OXYGEN' }))).toBe(false);
  });

  it('names: letters, space, hyphen, apostrophe and period only, with a length limit', () => {
    for (const bad of ['', '   ', 'Dana1', 'DOB 1/2/1940', 'a@b', 'Dana <b>', 'MRN#44', '-Dana', 'x'.repeat(PILOT_NAME_MAX + 1), 'Dana\nSmith']) {
      expect(ok(valid({ firstName: bad }))).toBe(false);
      expect(ok(valid({ lastName: bad }))).toBe(false);
    }
    for (const good of ['José', 'Mary Ann', 'St. James', 'Nguyễn', 'x'.repeat(PILOT_NAME_MAX)]) {
      expect(ok(valid({ firstName: good }))).toBe(true);
    }
  });

  it('email: one plain address with a length limit', () => {
    for (const bad of ['', 'dana', 'dana@', '@x.com', 'dana@x', 'dana smith@x.com', 'dana@x.com, other@y.com', 'dana@x..com', '<dana@x.com>', `${'a'.repeat(PILOT_EMAIL_MAX)}@x.com`]) {
      expect(ok(valid({ email: bad }))).toBe(false);
    }
    expect(ok(valid({ email: 'dana+test@x.org' }))).toBe(true);
  });

  it('refuses non-string and non-object bodies', () => {
    expect(ok(null)).toBe(false);
    expect(ok('text')).toBe(false);
    expect(ok(valid({ firstName: { a: 1 } }))).toBe(false);
  });
});

describe('pilot render token (signed timestamp, no third-party bot check)', () => {
  const NOW = 1_800_000_000_000;
  beforeEach(() => { process.env.NEXTAUTH_SECRET = 'pilot-test-secret'; });

  it('is too fast under 3 seconds, ok after, expired after the max age', () => {
    const t = mintPilotRenderToken(NOW);
    expect(verifyPilotRenderToken(t, NOW + PILOT_MIN_FILL_MS - 1)).toBe('too_fast');
    expect(verifyPilotRenderToken(t, NOW + PILOT_MIN_FILL_MS)).toBe('ok');
    expect(verifyPilotRenderToken(t, NOW + PILOT_TOKEN_MAX_AGE_MS + 1)).toBe('expired');
  });

  it('refuses a changed timestamp, a changed signature, junk, and a token signed with another secret', () => {
    const t = mintPilotRenderToken(NOW);
    const [ts, sig] = t.split('.') as [string, string];
    expect(verifyPilotRenderToken(`${Number(ts) - 60_000}.${sig}`, NOW + 5000)).toBe('invalid');
    expect(verifyPilotRenderToken(`${ts}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`, NOW + 5000)).toBe('invalid');
    for (const junk of ['', 'abc', undefined, null, 12345, `${ts}.`]) expect(verifyPilotRenderToken(junk, NOW + 5000)).toBe('invalid');
    process.env.NEXTAUTH_SECRET = 'another-secret';
    expect(verifyPilotRenderToken(t, NOW + 5000)).toBe('invalid');
  });

  it('fails closed with no secret configured', () => {
    delete process.env.NEXTAUTH_SECRET;
    expect(mintPilotRenderToken(NOW)).toBe('');
    expect(verifyPilotRenderToken('', NOW)).toBe('invalid');
  });
});

describe('the form itself has no place for patient information', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/app/request/PilotRequestForm.tsx'), 'utf8');
  const page = fs.readFileSync(path.join(process.cwd(), 'src/app/request/page.tsx'), 'utf8');

  it('has no textarea, file input, phone, date or ZIP field', () => {
    expect(src).not.toMatch(/<textarea/i);
    expect(src).not.toMatch(/type="(file|tel|date|number|search|url)"/);
    expect(src).not.toMatch(/zip|postal/i);
  });

  it('typed inputs are exactly first name, last name, work email, plus the hidden honeypot', () => {
    const inputs = [...src.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]);
    const typed = inputs.filter((i) => !/type="checkbox"/.test(i));
    expect(typed).toHaveLength(4);
    expect(typed.filter((i) => /name="(firstName|lastName|email)"/.test(i))).toHaveLength(3);
    expect(typed.filter((i) => /PILOT_HONEYPOT_FIELD/.test(i))).toHaveLength(1);
    for (const i of typed.filter((x) => !/PILOT_HONEYPOT_FIELD/.test(x))) expect(i).toMatch(/maxLength=\{/);
  });

  it('page is noindex, loads no third-party script, and uses the approved fee wording', () => {
    expect(page).toMatch(/index: false/);
    expect(page + src).not.toMatch(/<script|next\/script|recaptcha|hcaptcha|turnstile|gtag|googletagmanager|analytics/i);
    expect(page).toContain('We do not currently charge homes a placement fee.');
    expect(page + src).not.toMatch(/never charge|always free|automat|instant/i);
  });
});
