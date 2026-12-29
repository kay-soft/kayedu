import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports only: the gates run this outside the Next.js runtime.
import { writeAuditRow } from "./audit-row.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * What every writer of a staff invitation shares: how long a link lives, which
 * invitations a branch may see, and what happens to the ones an Owner leaves
 * behind. Issuing one is `issueStaffInvitation`
 * (`staff-membership.ts`); the link of a change of Owner is `owner-change.ts`.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** How long a staff invitation stays open (Users & Roles, a change of Owner and the seed). */
export const STAFF_INVITE_TTL_DAYS = 7;

export const staffInviteExpiry = (now: Date): Date =>
  new Date(now.getTime() + STAFF_INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);

/**
 * BUG4 (D-BUG4-5): the link of a change of Owner is KayEdu's. No branch lists
 * it, revokes it, or supersedes it by inviting the same address: every read
 * and write a branch makes on `Invitation` spreads this.
 */
export const BRANCH_INVITATION = { ownerChange: null } satisfies Prisma.InvitationWhereInput;

/**
 * An OWNER who stops being one takes their unaccepted invitations with them
 * (SEC-42): a departing owner must not leave a week-long OWNER invitation
 * behind. Revoked branch by branch across the organisation an Owner reaches —
 * one `centerId`-scoped write per branch, never a cross-centre `where`.
 */
export async function revokeInvitationsFrom(
  db: Db,
  input: { inviterUserId: string; actorUserId: string; branchIds: Iterable<string>; auditCenterId: string },
): Promise<number> {
  let revoked = 0;
  for (const branchId of new Set(input.branchIds)) {
    const { count } = await db.invitation.updateMany({
      where: scopedWhere(branchId, { invitedBy: input.inviterUserId, status: "PENDING" as const, ...BRANCH_INVITATION }),
      data: { status: "REVOKED" },
    });
    revoked += count;
  }
  if (revoked > 0) {
    await writeAuditRow(db, {
      centerId: input.auditCenterId,
      actorUserId: input.actorUserId,
      action: "invitation.revoke",
      entityType: "User",
      entityId: input.inviterUserId,
      after: { trigger: "inviterLostOwner", count: revoked },
    });
  }
  return revoked;
}
