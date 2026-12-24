/**
 * report-facility-inventory.ts: what the directory holds, how much of it is
 * usable today, and who to call next.
 *
 * READ-ONLY. It runs two `findMany` reads and prints. It changes no data, sends
 * nothing, calls no one and changes no setting. The loader it uses
 * (src/lib/availability/inventory-report.ts) is typed so it cannot reach a
 * write method. With --out it saves the output to one local file.
 *
 * Usage (against whichever DATABASE_URL is in the env, e.g. the Render shell):
 *   npx tsx scripts/report-facility-inventory.ts                    # summary tables
 *   npx tsx scripts/report-facility-inventory.ts --csv              # call list as CSV (opens in Excel)
 *   npx tsx scripts/report-facility-inventory.ts --json             # everything, machine-readable
 *   npx tsx scripts/report-facility-inventory.ts --as-of 2027-01-19 # freshness as it will stand that day
 *   npx tsx scripts/report-facility-inventory.ts --csv --county Cuyahoga
 *   npx tsx scripts/report-facility-inventory.ts --csv --cities "Beachwood,Lyndhurst,Euclid"
 *   npx tsx scripts/report-facility-inventory.ts --csv --out call-list.csv
 *
 * --as-of reads today's data and judges freshness at noon UTC on that date. A
 * future date answers "what will have expired by then".
 * --county / --cities narrow the call list only; the summary always covers everything.
 *
 * Output is business information: facility names, business phone numbers, and the
 * name of the admissions contact who agreed to the weekly email. No resident or
 * family data, no login emails, no contact email addresses.
 */

import { writeFileSync } from 'fs';
import { buildInventoryReport, callListCsv, loadInventory, renderSummaryText } from '@/lib/availability/inventory-report';
import { prisma } from '@/lib/prisma';

function flagValue(name: string): string | null {
  const i = process.argv.indexOf(name);
  if (i === -1) return null;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : null;
}

function parseAsOf(raw: string | null): Date | undefined {
  if (raw == null) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error('--as-of takes a date like 2027-01-19');
  const d = new Date(`${raw}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error('--as-of takes a date like 2027-01-19');
  return d;
}

const list = (raw: string | null): string[] => (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);

async function main() {
  const asJson = process.argv.includes('--json');
  const asCsv = process.argv.includes('--csv');
  if (process.argv.includes('--as-of') && !flagValue('--as-of')) throw new Error('--as-of takes a date like 2027-01-19');
  const now = parseAsOf(flagValue('--as-of'));
  const out = flagValue('--out');

  const data = await loadInventory(prisma);
  const report = buildInventoryReport(data, {
    now,
    counties: list(flagValue('--county')),
    cities: list(flagValue('--cities')),
  });

  const text = asJson ? JSON.stringify(report, null, 2) + '\n' : asCsv ? callListCsv(report.callList) : renderSummaryText(report);
  if (out) {
    writeFileSync(out, text, 'utf8');
    console.error(`Wrote ${out}`);
  } else {
    process.stdout.write(text);
  }
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
