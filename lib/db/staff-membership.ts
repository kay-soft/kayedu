import { randomBytes } from "node:crypto";
import type { Center, Invitation, Membership, Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports only: `npm run check:permissions` runs these writers
// outside the Next.js runtime (the lib/db/permissions.ts pattern).
import type { Permission } from "../auth/permissions.ts";
import { withAccessNotices } from "./access-notices.ts";
import { writeAuditRow } from "./audit-row.ts";
import { applyOwnerChange, lockOwnerChange } from "./owner-change.ts";
import { isAccessibleCenter } from "./platform.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { BRANCH_INVITATION, STAFF_INVITE_TTL_DAYS, staffInviteExpiry } from "./staff-invitations.ts";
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

// ── Staff invitations (Y3, D-Y03) ────────────────────────────────────────────

export { STAFF_INVITE_TTL_DAYS };

/**
 * **The one writer of a staff invitation** — Users & Roles' Invite and the
 * seed's waiting Owner invitation. Supersedes (REVOKED) any pending invitation
 * for the same email and role at that branch, creates the new one with an
 * unguessable token, and audits `invitation.create` ids-only on the same
 * transaction (the address stays on the invitation row, D-20). The rules —
 * `membership.role.assign`, an existing member — are the caller's. `token` is
 * for the seed's fixed dev-only link; every other caller lets it be random.
 */
export async function issueStaffInvitation(
  tx: Prisma.TransactionClient,
  input: {
    centerId: string;
    email: string;
    role: Role;
    invitedBy: string;
    now?: Date;
    token?: string;
  },
): Promise<Invitation> {
  const now = input.now ?? new Date();
  await tx.invitation.updateMany({
    where: scopedWhere(input.centerId, { email: input.email, role: input.role, status: "PENDING" as const, ...BRANCH_INVITATION }),
    data: { status: "REVOKED" },
  });
  const expiresAt = staffInviteExpiry(now);
  const invitation = await tx.invitation.create({
    data: {
      centerId: input.centerId,
      email: input.email,
      role: input.role,
      token: input.token ?? randomBytes(32).toString("base64url"),
      invitedBy: input.invitedBy,
      expiresAt,
    },
  });
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.invitedBy,
    action: "invitation.create",
    entityType: "Invitation",
    entityId: invitation.id,
    after: { role: input.role, expiresAt: expiresAt.toISOString() },
  });
  return invitation;
}

/** Why an invitation link no longer works (message keys under `Auth.errors`). */
export type InvitationProblem = "inviteNotFound" | "inviteAlreadyAccepted" | "centerInactive" | "inviteExpired";

/**
 * What the invite page, the register page and the accept writer all say about
 * one invitation: null while it can be accepted. A revoked one reads as not
 * found (nothing about it is told).
 */
export function invitationProblem(
  invitation: (Pick<Invitation, "status" | "expiresAt"> & { center: Pick<Center, "lifecycleState" | "deletedAt" | "kind"> }) | null,
  now: Date = new Date(),
): InvitationProblem | null {
  if (!invitation || invitation.status === "REVOKED") return "inviteNotFound";
  if (invitation.status === "ACCEPTED") return "inviteAlreadyAccepted";
  if (!isAccessibleCenter(invitation.center)) return "centerInactive";
  if (invitation.status === "EXPIRED" || invitation.expiresAt < now) return "inviteExpired";
  return null;
}

export type AcceptInvitationError = InvitationProblem | "inviteEmailMismatch" | "emailNotConfirmed";

export type AcceptInvitationResult =
  | { ok: true; centerId: string; centerName: string; centerNameEn: string | null; role: Role; membershipId: string }
  | { ok: false; error: AcceptInvitationError };

class InvitationNoLongerPending extends Error {}

/**
 * **Accepting a staff invitation — the one path** (SEC-42, D-01; Y3). Both
 * the invite page's accept (a signed-in account, posted from the client after
 * the page has loaded — never on the GET) and a sign-up that started from the
 * link call this. Refused, in order: no such (or a revoked) invitation, used,
 * a branch that is not accessible, expired (marked EXPIRED); a login whose
 * email is not the invited one; and, under REQUIRE_EMAIL_CONFIRMATION, an
 * email Supabase has not confirmed. Then the invitation is **claimed
 * conditionally inside the transaction, before the membership** — a revoke or
 * a second accept that lands in between leaves no membership behind, so each
 * link is used once. The membership write is a permission change: audited
 * `membership.create`, ids only, on the same transaction.
 *
 * BUG4 (D-BUG4-5): the link of a **change of Owner** is accepted here like any
 * other, and the change happens in the same transaction, under the
 * organization's lock: the new Owner's membership, then what was chosen for the
 * Owner before (`applyOwnerChange`). A change cancelled meanwhile rolls it all
 * back.
 */
export async function acceptInvitationFor(
  prisma: PrismaClient,
  user: { id: string; email: string | null; emailVerifiedAt: Date | null },
  token: string,
  options: { requireEmailConfirmation: boolean; now?: Date },
): Promise<AcceptInvitationResult> {
  const now = options.now ?? new Date();
  const invitation = await prisma.invitation.findUnique({
    where: { token },
    include: { center: true, ownerChange: { select: { id: true, organizationId: true } } },
  });
  const problem = invitationProblem(invitation, now);
  if (!invitation || problem) {
    if (invitation && problem === "inviteExpired" && invitation.status === "PENDING") {
      await prisma.invitation.updateMany({ where: { id: invitation.id, status: "PENDING" }, data: { status: "EXPIRED" } });
    }
    return { ok: false, error: problem ?? "inviteNotFound" };
  }
  // The token is bound to the invited email (D-01): only the login holding
  // that email may use it — and, under REQUIRE_EMAIL_CONFIRMATION, only once
  // Supabase has confirmed that the login controls it.
  if (!user.email || user.email.toLowerCase() !== invitation.email.toLowerCase()) {
    return { ok: false, error: "inviteEmailMismatch" };
  }
  if (options.requireEmailConfirmation && !user.emailVerifiedAt) {
    return { ok: false, error: "emailNotConfirmed" };
  }

  let membership: Membership;
  try {
    membership = await prisma.$transaction(async (tx) => {
      const { ownerChange } = invitation;
      if (ownerChange) await lockOwnerChange(tx, ownerChange.organizationId);
      const claimed = await tx.invitation.updateMany({
        // The token too: KayEdu's "New link" keeps the row and stops the old one.
        where: { id: invitation.id, token, status: "PENDING", expiresAt: { gt: now } },
        data: { status: "ACCEPTED" },
      });
      if (claimed.count !== 1) throw new InvitationNoLongerPending();

      // Y2 (D-Y02): the same row when the person held this role here —
      // reactivated and, if an Owner had removed them, no longer removed.
      const accepted = await acceptInvitationMembership(tx.membership, {
        userId: user.id,
        centerId: invitation.centerId,
        role: invitation.role,
        now,
      });
      await writeAuditRow(tx, {
        centerId: invitation.centerId,
        actorUserId: user.id,
        action: "membership.create",
        entityType: "Membership",
        entityId: accepted.id,
        after: { userId: user.id, role: invitation.role, via: "invitation", invitationId: invitation.id },
      });
      if (ownerChange && !(await applyOwnerChange(tx, { ownerChangeId: ownerChange.id, newOwnerUserId: user.id, now }))) {
        throw new InvitationNoLongerPending();
      }
      return accepted;
    }, WRITE_TRANSACTION_OPTIONS);
  } catch (error) {
    if (error instanceof InvitationNoLongerPending) return { ok: false, error: "inviteNotFound" };
    throw error;
  }

  return {
    ok: true,
    centerId: invitation.centerId,
    centerName: invitation.center.name,
    centerNameEn: invitation.center.nameEn,
    role: invitation.role,
    membershipId: membership.id,
  };
}
