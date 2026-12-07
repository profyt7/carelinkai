/**
 * POST /api/discharge-planner/placement-request — RETIRED (410 Gone).
 *
 * This legacy "direct" path emailed free-text patient details straight to each
 * home's operator, with no test-request or demo-listing check. Planner requests
 * now go only through the concierge queue (/api/discharge-planner/concierge),
 * where patient details stay in-app and are never emailed.
 *
 * The handler deliberately reads nothing (no session, no body, no database, no
 * email) so it cannot send anything, whoever calls it.
 */

export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";

const PLACEMENT_REQUEST_RETIRED_CODE = "PLACEMENT_REQUEST_RETIRED";

function gone() {
  return NextResponse.json(
    {
      error:
        "Direct placement requests have been retired. Submit a concierge request instead; patient details stay in the app and are never emailed.",
      code: PLACEMENT_REQUEST_RETIRED_CODE,
      use: "/api/discharge-planner/concierge",
    },
    { status: 410 },
  );
}

export async function POST() {
  return gone();
}
