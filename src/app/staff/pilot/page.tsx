/**
 * /staff/pilot — planner pilot queue (STAFF, ADMIN). Server-rendered list, no shell.
 * Shows the planner's first name, last name, employer and job role, and the request's
 * fixed-choice fields. Never email, phone, patient fields or ZIP (src/lib/pilot/staff-queue.ts).
 */
export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { listPilotQueue } from '@/lib/pilot/staff-queue';

export const metadata = { title: 'Pilot requests · CareLinkAI', robots: { index: false, follow: false } };

const STATUS_LABEL: Record<string, string> = { SUBMITTED: 'New', MATCHING: 'In progress', SHORTLIST_READY: 'Shortlist sent' };

export default async function StaffPilotQueuePage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect('/auth/login?callbackUrl=/staff/pilot');
  const role = String(session.user.role);
  if (role !== 'STAFF' && role !== 'ADMIN') redirect('/dashboard');

  const requests = await listPilotQueue();

  return (
    <div className="min-h-screen bg-neutral-50 px-4 py-10" data-testid="staff-pilot-queue">
      <div className="mx-auto max-w-3xl">
        <p className="text-sm"><Link href="/staff" className="font-semibold text-primary-700 underline">Staff home</Link></p>
        <h1 className="mt-3 text-2xl font-bold text-neutral-900">Pilot requests</h1>
        <p className="mt-2 text-neutral-700">Requests from the planner pilot form. Open one to draft a shortlist for an admin to review and send.</p>

        {requests.length === 0 ? (
          <p className="mt-8 rounded-2xl border border-dashed border-neutral-300 bg-white p-6 text-neutral-700" data-testid="staff-pilot-empty">No pilot requests yet.</p>
        ) : (
          <ul className="mt-8 space-y-3">
            {requests.map((r) => (
              <li key={r.id}>
                <Link href={`/staff/pilot/${r.id}`} data-testid="staff-pilot-row" className="block rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm hover:border-primary-400">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-semibold text-neutral-900">
                      {r.planner.firstName} {r.planner.lastName}
                      {r.isTest && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Test</span>}
                    </p>
                    <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-800">{STATUS_LABEL[r.status] ?? r.status}</span>
                  </div>
                  <p className="mt-1 text-sm text-neutral-700">{[r.planner.role, r.planner.employer].filter(Boolean).join(' · ') || 'Employer not listed'}</p>
                  <p className="mt-2 text-sm text-neutral-700">{[r.careLevel, r.region, r.timeline].filter(Boolean).join(' · ')}</p>
                  <p className="mt-1 text-xs text-neutral-600">
                    Received {new Date(r.submittedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })}
                    {r.draft.length > 0 ? ` · draft: ${r.draft.length} ${r.draft.length === 1 ? 'home' : 'homes'}` : ''}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
