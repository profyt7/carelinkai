/**
 * /staff/pilot/[id] — one pilot request (STAFF, ADMIN). 404 unless it is a confirmed
 * pilot-form request with no patient field (checked on the server, src/lib/pilot/staff-queue.ts).
 */
export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { getServerSession } from 'next-auth';
import { notFound, redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { getPilotRequest } from '@/lib/pilot/staff-queue';
import DraftShortlist from './DraftShortlist';

export const metadata = { title: 'Pilot request · CareLinkAI', robots: { index: false, follow: false } };

export default async function StaffPilotRequestPage({ params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect(`/auth/login?callbackUrl=/staff/pilot/${encodeURIComponent(params.id)}`);
  const role = String(session.user.role);
  if (role !== 'STAFF' && role !== 'ADMIN') redirect('/dashboard');

  const request = await getPilotRequest(params.id, { id: String(session.user.id), role });
  if (!request) notFound();

  const facts: Array<[string, string]> = [
    ['Planner', `${request.planner.firstName} ${request.planner.lastName}`.trim()],
    ['Job role', request.planner.role ?? 'Not given'],
    ['Employer', request.planner.employer ?? 'Not listed'],
    ['Care level', request.careLevel ?? 'Not given'],
    ['Area', request.region ?? 'Not given'],
    ['Timeline', request.timeline ?? 'Not given'],
    ['Payer', request.payer ?? 'Not given'],
    ['Needs', request.needs.length ? request.needs.join(', ') : 'None selected'],
  ];

  return (
    <div className="min-h-screen bg-neutral-50 px-4 py-10" data-testid="staff-pilot-request">
      <div className="mx-auto max-w-3xl">
        <p className="text-sm"><Link href="/staff/pilot" className="font-semibold text-primary-700 underline">All pilot requests</Link></p>
        <h1 className="mt-3 text-2xl font-bold text-neutral-900">
          Pilot request
          {request.isTest && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 align-middle text-xs font-semibold text-amber-900">Test</span>}
        </h1>
        <dl className="mt-6 grid grid-cols-1 gap-x-6 gap-y-3 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm sm:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs font-semibold uppercase tracking-wide text-neutral-600">{k}</dt>
              <dd className="mt-0.5 text-neutral-900">{v}</dd>
            </div>
          ))}
        </dl>
        <DraftShortlist id={request.id} initialStatus={request.status} initialDraft={request.draft} canEdit={request.canEdit} />
      </div>
    </div>
  );
}
