/**
 * /request — the planner pilot's public request form.
 *
 * Server-rendered, noindex, not in the sitemap. NO PATIENT INFORMATION: every
 * field is a fixed list except the planner's own first name, last name and work
 * email. While the pilot is paused (the default) or full for the week the form
 * is not rendered at all. No third-party script, tracker or bot check.
 */

export const dynamic = 'force-dynamic';

import type { Metadata } from 'next';
import { publicMetadata } from '@/lib/seo/page-meta';
import { EYEBROW, HERO_BAND } from '@/components/site/brand';
import { pilotEmployerOptions } from '@/lib/pilot/employers';
import { PILOT_CARE_LEVELS, PILOT_JOB_ROLES, PILOT_NEEDS, PILOT_PAYER_OPTIONS, PILOT_REGIONS, PILOT_TIMELINES } from '@/lib/pilot/options';
import { isPilotPaused } from '@/lib/pilot/pause';
import { pilotSlotsLeft } from '@/lib/pilot/create-request';
import { mintPilotRenderToken } from '@/lib/pilot/render-token';
import PilotRequestForm from './PilotRequestForm';

export const metadata: Metadata = publicMetadata({
  path: '/request',
  title: 'Request Open Beds for a Discharge',
  description:
    'Greater Cleveland discharge planners: ask for a short list of senior care homes with open beds. No patient information. A person reviews every request.',
  index: false,
});

async function formState(): Promise<'open' | 'paused' | 'full'> {
  if (await isPilotPaused()) return 'paused';
  try {
    return (await pilotSlotsLeft()) > 0 ? 'open' : 'full';
  } catch {
    return 'paused';
  }
}

export default async function PilotRequestPage() {
  const state = await formState();

  return (
    <div className="bg-neutral-50" data-testid="pilot-request-page">
      <section className={HERO_BAND}>
        <div className="mx-auto max-w-3xl px-6 py-12">
          <p className={EYEBROW}>Discharge planner pilot · Greater Cleveland</p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-neutral-900 sm:text-4xl">
            Ask for a short list of homes with open beds
          </h1>
          <p className="mt-4 text-lg text-neutral-700">
            Tell us the level of care, the payer, the area and the timeline. A person at CareLinkAI reviews every request and
            checks the homes before anything is shared with you.
          </p>
          <p className="mt-3 text-neutral-700">
            Free for discharge planners. We do not currently charge homes a placement fee.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-6 py-10">
        <div
          className="rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 text-sm text-amber-900"
          role="note"
          data-testid="pilot-no-patient-info"
        >
          <strong>Do not send patient information.</strong> This form has no place for a patient&rsquo;s name, date of birth,
          diagnosis, record number or notes, and we do not want them. Pick from the lists only.
        </div>

        <div className="mt-6 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm sm:p-8">
          {state === 'open' ? (
            <PilotRequestForm
              renderToken={mintPilotRenderToken()}
              employers={pilotEmployerOptions()}
              jobRoles={PILOT_JOB_ROLES}
              careLevels={PILOT_CARE_LEVELS}
              payerOptions={PILOT_PAYER_OPTIONS}
              regions={PILOT_REGIONS}
              timelines={PILOT_TIMELINES}
              needs={PILOT_NEEDS}
            />
          ) : (
            <div data-testid={`pilot-request-${state}`}>
              <h2 className="text-xl font-semibold text-neutral-900">
                {state === 'paused' ? 'Requests are not open yet' : 'The pilot is full for this week'}
              </h2>
              <p className="mt-2 text-neutral-700">
                {state === 'paused'
                  ? 'We are taking a small number of requests at a time. Please check back soon.'
                  : 'We take a small number of requests each week so a person can review every one. Please try again next week.'}
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
