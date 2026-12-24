/**
 * GET /api/discharge-planner/dashboard
 * Get dashboard data for discharge planners
 */

export const dynamic = "force-dynamic";

import { NOT_UNCONFIRMED } from '@/lib/pilot/unconfirmed';
import { NextRequest, NextResponse } from "next/server";
import { restrictedPilotResponse } from '@/lib/pilot/restricted-mode';
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, phiStepUpResponse } from "@/lib/auth-utils";
import { UserRole } from "@prisma/client";

export async function GET(request: NextRequest) {
  // Restricted pilot mode: the older planner portal is closed on the server (no session, body or database read).
  const closed = await restrictedPilotResponse('planner_portal');
  if (closed) return closed;
  console.log("📊 [DP-DASHBOARD] Dashboard request received");

  try {
    // Require DISCHARGE_PLANNER role
    const user = await requireRole([UserRole.DISCHARGE_PLANNER, UserRole.ADMIN]);
    // Patient case data is PHI: a DP without 2FA is sent to setup first (step-up).
    const stepUp = phiStepUpResponse(user);
    if (stepUp) return stepUp;

    // Get recent searches
    const recentSearches = await prisma.placementSearch.findMany({
      where: {
        userId: user.id,
        AND: [NOT_UNCONFIRMED],
      },
      include: {
        placementRequests: {
          include: {
            home: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 20,
    });

    // Get pending placement requests
    const pendingRequests = await prisma.placementRequest.findMany({
      where: {
        search: {
          userId: user.id,
        },
        status: {
          in: ["PENDING", "SENT", "VIEWED"],
        },
      },
      include: {
        home: {
          select: {
            id: true,
            name: true,
            operator: {
              select: {
                user: {
                  select: {
                    email: true,
                    phone: true,
                  },
                },
              },
            },
          },
        },
        search: {
          select: {
            queryText: true,
            createdAt: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 50,
    });

    // Calculate statistics
    const stats = {
      totalSearches: await prisma.placementSearch.count({
        where: { userId: user.id, AND: [NOT_UNCONFIRMED] },
      }),
      totalPlacements: await prisma.placementRequest.count({
        where: {
          search: { userId: user.id },
        },
      }),
      successfulPlacements: await prisma.placementRequest.count({
        where: {
          search: { userId: user.id },
          status: "ACCEPTED",
        },
      }),
      pendingResponses: pendingRequests?.length ?? 0,
    };

    // Get searches from last 30 days
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const recentStats = {
      searchesLast30Days: await prisma.placementSearch.count({
        where: {
          userId: user.id,
          AND: [NOT_UNCONFIRMED],
          createdAt: { gte: thirtyDaysAgo },
        },
      }),
      placementsLast30Days: await prisma.placementRequest.count({
        where: {
          search: { userId: user.id },
          createdAt: { gte: thirtyDaysAgo },
        },
      }),
    };

    // Concierge requests are tracked on PlacementSearch (not PlacementRequest), so
    // the legacy placement counters above stay 0 for them — surface them explicitly
    // so a ready shortlist shows on the landing dashboard, not just the Concierge tab.
    const conciergeStats = {
      conciergeShortlistReady: await prisma.placementSearch.count({
        where: { userId: user.id, isConcierge: true, conciergeStatus: 'SHORTLIST_READY' },
      }),
      conciergeActive: await prisma.placementSearch.count({
        where: { userId: user.id, isConcierge: true, conciergeStatus: { in: ['SUBMITTED', 'MATCHING'] } },
      }),
    };

    console.log("📊 [DP-DASHBOARD] ✅ Dashboard data fetched");

    return NextResponse?.json?.(
      {
        recentSearches,
        pendingRequests,
        stats: {
          ...stats,
          ...recentStats,
          ...conciergeStats,
        },
      },
      { status: 200 }
    );
  } catch (error: any) {
    console.error("📊 [DP-DASHBOARD] ❌ Error:", error);
    return NextResponse?.json?.(
      { error: error?.message ?? "Failed to fetch dashboard data" },
      { status: 500 }
    );
  }
}
