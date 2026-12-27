/**
 * What "centre staff" means to a query (R9).
 *
 * Users & Roles lists and invites OWNER / MANAGER / RECEPTIONIST / ACCOUNTANT
 * only. Teachers are `Membership` rows too (CLAUDE.md rule 4), but they are
 * managed on the Teachers page — so the staff screen's reads pin the role set
 * here, in the data layer, rather than hiding teachers in the UI. Pure (type
 * imports only) so `npm run check:card-layout` runs the *exact* filters the
 * screen runs.
 */
import type { Prisma } from "@prisma/client";

import { CENTER_STAFF_ROLES } from "../auth/permissions.ts";
import { BRANCH_INVITATION } from "./staff-invitations.ts";

/**
 * Memberships the staff screen may list. Y2 (D-Y02): never a removed one —
 * an Owner took that former member off Users & Roles (`removedAt`), and the
 * row stays only so history keeps naming them.
 */
export function staffMembershipFilter(
  where?: Prisma.MembershipWhereInput,
): Prisma.MembershipWhereInput {
  return { ...where, role: { in: [...CENTER_STAFF_ROLES] }, removedAt: null };
}

/**
 * Invitations the staff screen may list. A pending TEACHER invitation is not
 * staff, and the link of a change of Owner is KayEdu's alone (BUG4, D-BUG4-5).
 */
export function staffInvitationFilter(
  where?: Prisma.InvitationWhereInput,
): Prisma.InvitationWhereInput {
  return { ...where, role: { in: [...CENTER_STAFF_ROLES] }, ...BRANCH_INVITATION };
}
