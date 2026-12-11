/**
 * /staff — the only signed-in page a STAFF account can open (besides /auth/*).
 * Deliberately standalone: no dashboard shell, no data, no API calls. It links to
 * the planner pilot queue (/staff/pilot).
 */

export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';

export const metadata = { title: 'Staff · CareLinkAI', robots: { index: false, follow: false } };

export default async function StaffHomePage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect('/auth/login?callbackUrl=/staff');
  const role = String(session.user.role);
  if (role !== 'STAFF' && role !== 'ADMIN') redirect('/dashboard');

  return (
    <div className="min-h-screen bg-neutral-50 px-4 py-16" data-testid="staff-home">
      <div className="mx-auto max-w-lg rounded-2xl border border-neutral-200 bg-white p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">CareLinkAI · Staff</p>
        <h1 className="mt-2 text-2xl font-bold text-neutral-900">Your work</h1>
        <p className="mt-3 text-neutral-700">
          This account has limited access. It can open the planner pilot requests and nothing else.
        </p>
        <p className="mt-6">
          <Link href="/staff/pilot" data-testid="staff-pilot-link" className="inline-flex min-h-[44px] items-center rounded-lg bg-primary-600 px-5 font-semibold text-white hover:bg-primary-700">
            Open pilot requests
          </Link>
        </p>
        <p className="mt-6">
          <Link href="/auth/logout" className="font-semibold text-primary-700 underline">
            Sign out
          </Link>
        </p>
      </div>
    </div>
  );
}
