import SiteShell from '@/components/site/SiteShell';

/** Planner pilot request form: public site header + footer. */
export default function PilotRequestLayout({ children }: { children: React.ReactNode }) {
  return <SiteShell>{children}</SiteShell>;
}
