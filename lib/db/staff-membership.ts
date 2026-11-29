import type { Membership, Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports only: `npm run check:permissions` runs these writers
// outside the Next.js runtime (the lib/db/permissions.ts pattern).
import type { Permission } from "../auth/permissions.ts";
import { withAccessNotices } from "./access-notices.ts";
import { writeAuditRow } from "./audit-row.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Removing a former staff member from Users & Roles (Y2, D-Y02).** A
 * deactivated membership is still listed (deactivation is reversible); an
 * OWNER can now take it off the list for good. The row stays — every audit
 * row, payment, expense and settlement that names the person still resolves —
 * but `removedAt`/`removedBy` take it out of every staff read and picker
 * (`staffMembershipFilter`), and the database refuses a removed row that is
 * active (`Membership_removed_inactive_check`).
 *
 * Refused, in this order: without `membership.role.assign` (OWNER, ceiling-
 * forced); a row of another branch or already removed (not found); a TEACHER
 * (the Teachers page, R9); one's own row; an active member (deactivate
 * first); an OWNER row without `center.ownership.manage` (only an Owner
 * removes an Owner); and the branch's last active Owner. Its branch grants go
 * with it — a re-invited person starts from the role alone. Audited
 * `membership.remove`, ids only, on the same transaction.
 *
 * Accepting a new invitation for the same email and role reuses the row
 * (`@@unique([userId, centerId, role])` stays): `acceptInvitationMembership`
 * clears both columns as it reactivates.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type RemoveStaffError =
  | "forbidden"
  | "notFound"
  | "teacherViaTeachersPage"
  | "selfEdit"
  | "removeActive"
  | "ownerOnly"
  | "lastOwner";

export type RemoveStaffResult = { ok: true } | { ok: false; error: RemoveStaffError };

/** Runs `fn` in a transaction — or in the caller's, when `db` already is one. */
function inTransaction<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? db.$transaction(fn, WRITE_TRANSACTION_OPTIONS) : fn(db);
}

export async function removeStaffMembership(
  db: Db,
  input: {
    centerId: string;
    membershipId: string;
    actorUserId: string;
    /** The actor's resolved permissions at this branch (`ctxCan` in the app, `can` in the gate). */
    can: (permission: Permission) => boolean;
    now?: Date;
  },
): Promise<RemoveStaffResult> {
  if (!input.can("membership.role.assign")) return { ok: false, error: "forbidden" };
  const now = input.now ?? new Date();

  return inTransaction(db, async (tx) => {
    const membership = await tx.membership.findFirst({
      where: scopedWhere(input.centerId, { id: input.membershipId, removedAt: null }),
    });
    if (!membership) return { ok: false, error: "notFound" } as const;
    if (membership.role === "TEACHER") return { ok: false, error: "teacherViaTeachersPage" } as const;
    if (membership.userId === input.actorUserId) return { ok: false, error: "selfEdit" } as const;
    if (membership.active) return { ok: false, error: "removeActive" } as const;
    if (membership.role === "OWNER") {
      if (!input.can("center.ownership.manage")) return { ok: false, error: "ownerOnly" } as const;
      const owners = await tx.membership.count({
        where: scopedWhere(input.centerId, { role: "OWNER" as const, active: true, removedAt: null }),
      });
      if (owners < 1) return { ok: false, error: "lastOwner" } as const;
    }

    // Conditional: a reactivation landing between the read and this write
    // leaves the row alone.
    const { count } = await tx.membership.updateMany({
      where: scopedWhere(input.centerId, { id: membership.id, active: false, removedAt: null }),
      data: { removedAt: now, removedBy: input.actorUserId },
    });
    if (count !== 1) return { ok: false, error: "notFound" } as const;
    const grants = await tx.membershipBranchGrant.deleteMany({ where: { membershipId: membership.id } });

    await writeAuditRow(tx, {
      centerId: input.centerId,
      actorUserId: input.actorUserId,
      action: "membership.remove",
      entityType: "Membership",
      entityId: membership.id,
      before: { role: membership.role, active: false },
      after: { removedAt: now.toISOString(), branchGrantsRevoked: grants.count },
    });
    return { ok: true } as const;
  });
}

/**
 * **The one writer of a staff (de)activation** — Users & Roles' Activate /
 * Deactivate, and the seed's former receptionist. The rules (D-09 reactivation
 * is OWNER-only, the Owner guard, never one's own row) are the caller's; this
 * is the write itself: the flag, `membership.activate`/`.deactivate` audited
 * ids-only, and the person's ACCESS_CHANGED notices (Y2), on one transaction.
 * A removed row is never touched (`removedAt: null` in the `where`).
 */
export async function setStaffMembershipActive(
  tx: Prisma.TransactionClient,
  input: {
    centerId: string;
    membership: Pick<Membership, "id" | "userId" | "active" | "joinedAt">;
    active: boolean;
    actorUserId: string;
    now?: Date;
  },
): Promise<void> {
  const now = input.now ?? new Date();
  const { membership } = input;
  await withAccessNotices(
    tx,
    membership.userId,
    async () => {
      await tx.membership.updateMany({
        where: scopedWhere(input.centerId, { id: membership.id, removedAt: null }),
        data: {
          active: input.active,
          // Re-activating someone who never accepted still counts as joining now.
          ...(input.active && !membership.joinedAt ? { joinedAt: now } : {}),
        },
      });
      await writeAuditRow(tx, {
        centerId: input.centerId,
        actorUserId: input.actorUserId,
        action: input.active ? "membership.activate" : "membership.deactivate",
        entityType: "Membership",
        entityId: membership.id,
        before: { active: membership.active },
        after: { active: input.active },
      });
    },
    now,
  );
}

/**
 * The membership an accepted invitation makes (or brings back): the same row
 * when this person already holds the role here — reactivated, and no longer
 * removed — else a new one. Takes the **acceptance transaction's** membership
 * delegate (`tx.membership`), so the write commits with the invitation's
 * conditional claim (SEC-42) and nothing else.
 */
export async function acceptInvitationMembership(
  memberships: Prisma.TransactionClient["membership"],
  input: { userId: string; centerId: string; role: Role; now?: Date },
): Promise<Membership> {
  const now = input.now ?? new Date();
  const existing = await memberships.findFirst({
    where: scopedWhere(input.centerId, { userId: input.userId, role: input.role }),
  });
  if (existing) {
    return memberships.update({
      where: { id: existing.id },
      data: { active: true, joinedAt: now, removedAt: null, removedBy: null },
    });
  }
  return memberships.create({
    data: { userId: input.userId, centerId: input.centerId, role: input.role, joinedAt: now },
  });
}
