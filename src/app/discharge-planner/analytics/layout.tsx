/**
 * Restricted pilot mode closes this older planner page (the API behind it refuses
 * on the server too). Planners are sent to the pilot request form instead.
 */
import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { isRestrictedPilotMode } from '@/lib/pilot/restricted-mode';

export const dynamic = 'force-dynamic';

export default async function RestrictedPilotGate({ children }: { children: ReactNode }) {
  if (await isRestrictedPilotMode()) redirect('/request');
  return <>{children}</>;
}
