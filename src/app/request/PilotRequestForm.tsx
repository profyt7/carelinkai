'use client';

import { useState } from 'react';
import { BTN_PRIMARY } from '@/components/site/brand';
import { PILOT_EMAIL_MAX, PILOT_HONEYPOT_FIELD, PILOT_NAME_MAX } from '@/lib/pilot/request-schema';

type Option = { code: string; label: string };
type EmployerOption = Option & { group: 'HOSPITAL_SYSTEM' | 'NURSING_FACILITY' | 'NOT_LISTED' };

interface Props {
  renderToken: string;
  employers: readonly EmployerOption[];
  jobRoles: readonly Option[];
  careLevels: readonly Option[];
  payerOptions: readonly Option[];
  regions: readonly Option[];
  timelines: readonly Option[];
  needs: readonly Option[];
}

const LABEL = 'block text-sm font-medium text-neutral-800';
const INPUT =
  'mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/30';

function Select({ name, label, options }: { name: string; label: string; options: readonly Option[] }) {
  return (
    <div>
      <label htmlFor={`pilot-${name}`} className={LABEL}>
        {label}
      </label>
      <select id={`pilot-${name}`} name={name} required defaultValue="" className={INPUT}>
        <option value="" disabled>
          Choose one
        </option>
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Planner pilot request form. The only typed fields are the planner's own first
 * name, last name and work email; everything else is a fixed list. There is no
 * free-text box, file input or location box, and "Not listed" has no text box.
 */
export default function PilotRequestForm(p: Props) {
  const [state, setState] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '');
    setState('submitting');
    setError(null);
    try {
      const res = await fetch('/api/pilot/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          firstName: text('firstName'),
          lastName: text('lastName'),
          email: text('email'),
          jobRole: text('jobRole'),
          employerCode: text('employerCode'),
          careLevel: text('careLevel'),
          payerOption: text('payerOption'),
          region: text('region'),
          timeline: text('timeline'),
          needs: f.getAll('needs').map(String),
          renderToken: p.renderToken,
          [PILOT_HONEYPOT_FIELD]: text(PILOT_HONEYPOT_FIELD),
        }),
      });
      if (res.ok) {
        setState('done');
        return;
      }
      const j = await res.json().catch(() => null);
      setError(typeof j?.error === 'string' ? j.error : 'Something went wrong. Please try again.');
      setState('error');
    } catch {
      setError('Something went wrong. Please try again.');
      setState('error');
    }
  }

  if (state === 'done') {
    return (
      <div role="status" data-testid="pilot-request-done">
        <h2 className="text-xl font-semibold text-neutral-900">We have your request</h2>
        <p className="mt-2 text-neutral-700">A person at CareLinkAI reviews every request. You do not need to send it again.</p>
      </div>
    );
  }

  const hospitals = p.employers.filter((e) => e.group === 'HOSPITAL_SYSTEM');
  const facilities = p.employers.filter((e) => e.group === 'NURSING_FACILITY');
  const notListed = p.employers.filter((e) => e.group === 'NOT_LISTED');

  return (
    <form onSubmit={onSubmit} className="space-y-8" data-testid="pilot-request-form">
      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold text-neutral-900">About you</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="pilot-firstName" className={LABEL}>
              Your first name
            </label>
            <input id="pilot-firstName" name="firstName" type="text" required maxLength={PILOT_NAME_MAX} autoComplete="given-name" pattern="[\p{L}][\p{L} .'’\-]*" className={INPUT} />
          </div>
          <div>
            <label htmlFor="pilot-lastName" className={LABEL}>
              Your last name
            </label>
            <input id="pilot-lastName" name="lastName" type="text" required maxLength={PILOT_NAME_MAX} autoComplete="family-name" pattern="[\p{L}][\p{L} .'’\-]*" className={INPUT} />
          </div>
        </div>
        <div>
          <label htmlFor="pilot-email" className={LABEL}>
            Your work email
          </label>
          <input id="pilot-email" name="email" type="email" required maxLength={PILOT_EMAIL_MAX} autoComplete="email" className={INPUT} />
        </div>
        <Select name="jobRole" label="Your role" options={p.jobRoles} />
        <div>
          <label htmlFor="pilot-employerCode" className={LABEL}>
            Where you work
          </label>
          <select id="pilot-employerCode" name="employerCode" required defaultValue="" className={INPUT}>
            <option value="" disabled>
              Choose one
            </option>
            <optgroup label="Hospital systems">
              {hospitals.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Nursing facilities">
              {facilities.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </optgroup>
            {notListed.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold text-neutral-900">What you need</legend>
        <p className="text-sm text-neutral-600">Lists only. Nothing here should identify a patient.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select name="careLevel" label="Level of care" options={p.careLevels} />
          <Select name="payerOption" label="Payer" options={p.payerOptions} />
          <Select name="region" label="Area" options={p.regions} />
          <Select name="timeline" label="Needed by" options={p.timelines} />
        </div>
        <div>
          <span className={LABEL}>Care needs (check any that apply)</span>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {p.needs.map((n) => (
              <label key={n.code} className="flex items-center gap-2 text-sm text-neutral-800">
                <input type="checkbox" name="needs" value={n.code} className="h-4 w-4 rounded border-neutral-300 text-primary-600 focus:ring-primary-500" />
                {n.label}
              </label>
            ))}
          </div>
        </div>
      </fieldset>

      {/* Honeypot: off-screen and skipped by keyboard and screen readers; people never fill it. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Company website
          <input type="text" name={PILOT_HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}

      <div>
        <button type="submit" disabled={state === 'submitting'} className={`${BTN_PRIMARY} disabled:opacity-60`}>
          {state === 'submitting' ? 'Sending…' : 'Send request'}
        </button>
        <p className="mt-3 text-xs text-neutral-600">
          A person reviews every request. Free for discharge planners. We do not currently charge homes a placement fee.
        </p>
      </div>
    </form>
  );
}
