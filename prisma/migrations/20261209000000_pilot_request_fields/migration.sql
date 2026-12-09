-- Planner pilot: fixed-code fields on a placement request (public request form).
-- Additive only: four nullable columns and one array that defaults to empty, so
-- existing rows are untouched and no backfill is needed. Values are codes from
-- fixed lists in src/lib/pilot/ (never free text).
ALTER TABLE "PlacementSearch" ADD COLUMN "region" TEXT;
ALTER TABLE "PlacementSearch" ADD COLUMN "timeline" TEXT;
ALTER TABLE "PlacementSearch" ADD COLUMN "needs" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "PlacementSearch" ADD COLUMN "payerOption" TEXT;
ALTER TABLE "PlacementSearch" ADD COLUMN "employerCode" TEXT;
