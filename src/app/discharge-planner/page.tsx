/**
 * Discharge Planner Dashboard
 * Main landing page for social workers and case managers
 */

import { Metadata } from "next";
import DashboardLayout from "@/components/layout/DashboardLayout";
import DischargePlannerDashboard from "./_components/DischargePlannerDashboard";
import { redirect } from "next/navigation";
import { isRestrictedPilotMode } from "@/lib/pilot/restricted-mode";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Discharge Planner Dashboard",
  description: "AI-powered placement assistance for social workers and case managers",
};

export default async function DischargePlannerPage() {
  // Restricted pilot mode: the older portal is closed; planners use the pilot request form.
  if (await isRestrictedPilotMode()) redirect("/request");
  return (
    <DashboardLayout title="Discharge Planner Dashboard" showSearch={false}>
      <DischargePlannerDashboard />
    </DashboardLayout>
  );
}
