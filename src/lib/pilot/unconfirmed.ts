/**
 * Planner pilot — an UNCONFIRMED request.
 *
 * A public-form request that names an existing planner's email was not sent by
 * a signed-in person, so nobody has shown they own that address. It is stored
 * with conciergeStatus 'UNCONFIRMED': it does not count toward the weekly cap,
 * is hidden from the admin queue, the planner's own lists and the metrics, and
 * every admin action on it is refused, until the planner confirms through the
 * one-time sign-in link (step 4), which moves it to SUBMITTED.
 */
export const PILOT_UNCONFIRMED_STATUS = 'UNCONFIRMED';

/** At most this many unconfirmed requests are kept per account in 7 days; more get the normal answer and file nothing. */
export const PILOT_MAX_UNCONFIRMED_PER_ACCOUNT = 3;

/**
 * Prisma `where` fragment: everything except unconfirmed rows. Spelled with an
 * explicit null branch because SQL `<>` drops rows whose status is null.
 * Use inside `AND: [NOT_UNCONFIRMED]`.
 */
export const NOT_UNCONFIRMED = {
  OR: [{ conciergeStatus: null }, { conciergeStatus: { not: PILOT_UNCONFIRMED_STATUS } }],
};

export function isUnconfirmed(row: { conciergeStatus?: string | null } | null | undefined): boolean {
  return row?.conciergeStatus === PILOT_UNCONFIRMED_STATUS;
}
