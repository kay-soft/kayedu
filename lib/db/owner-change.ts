import { randomBytes } from "node:crypto";
import type { InvitationStatus, Membership, OwnerChange, OwnerChangeOutcome, Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports only: `npm run check:admin` runs these writers outside the
// Next.js runtime, against the real accept path.
import { setSessionCutoff } from "../auth/session-cutoff.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import type { OwnerChangeError, OwnerChangeOutcomeKey, OwnerChangeRole } from "../owner-change.ts";
import { PERSON_NAME_SELECT } from "../person-name.ts";
import { withAccessNotices } from "./access-notices.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { notify } from "./notifications.ts";
import { grantMembershipBranch } from "./permissions.ts";
import { PLATFORM_ORGANIZATION, isAccessibleCenter } from "./platform.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { revokeInvitationsFrom, staffInviteExpiry } from "./staff-invitations.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Changing a center's Owner (BUG4, note 20, D-BUG4-5)** — the only writer of
 * `OwnerChange`. KayEdu admins only.
 *
 * - Starting one makes an OWNER invitation link and changes nobody's access.
 *   It happens when the new Owner accepts, inside the accept's own transaction
 *   (`acceptInvitationFor`): the new OWNER membership first, then what was
 *   chosen for the Owner before. So a center is never without an Owner, and a
 *   refused or expired link leaves everything as it was.
 * - Every step locks the organization's row first, so two accepts, or an
 *   accept and a cancel, happen one after the other and the second finds the
 *   change closed. One change waits per organization (a partial unique index).
 * - Nobody at the center sees it before that: no branch lists or revokes this
 *   invitation (`BRANCH_INVITATION`), and starting, renewing and cancelling are
 *   audited without a branch.
 * - The Owner before keeps any TEACHER membership: a teacher is managed on the
 *   Teachers page (R9). Their sessions end when their role changed, and they
 *   are told.
 * - The email and the reason stay on the record; an audit row holds ids (D-20).
 */

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export type OwnerChangeResult = { ok: true; id: string; token: string } | { ok: false; error: OwnerChangeError };

/** Unguessable, as every staff invitation's (`issueStaffInvitation`). */
const newInvitationToken = (): string => randomBytes(32).toString("base64url");

const owners = (centerId: string) =>
  scopedWhere(centerId, { role: "OWNER" as const, active: true, removedAt: null });

/** One organization's change of Owner at a time — the accept takes the same lock. */
export async function lockOwnerChange(tx: Tx, organizationId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} AND "ownerUserId" IS NULL FOR UPDATE`;
  return rows.length > 0;
}

function branchesOf(db: Db, organizationId: string) {
  return db.center.findMany({
    where: { organizationId },
    select: { id: true, name: true, nameEn: true, lifecycleState: true, deletedAt: true, kind: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}
type OrgBranch = Awaited<ReturnType<typeof branchesOf>>[number];

/** The active Owners' rows, one branch-scoped read per branch. */
async function ownerRows(db: Db, branches: readonly OrgBranch[]) {
  const rows = await Promise.all(
    branches.map((branch) =>
      db.membership.findMany({
        where: owners(branch.id),
        select: {
          id: true,
          userId: true,
          centerId: true,
          joinedAt: true,
          user: { select: { id: true, email: true, ...PERSON_NAME_SELECT } },
        },
        orderBy: { id: "asc" },
      }),
    ),
  );
  return rows.flat();
}

/** Where the link lets the new Owner in: a branch that opens, the current Owner's own when it does. */
function homeBranch(branches: readonly OrgBranch[], ownerCenterIds: readonly string[]): OrgBranch | null {
  const open = branches.filter((branch) => isAccessibleCenter(branch));
  return open.find((branch) => ownerCenterIds.includes(branch.id)) ?? open[0] ?? null;
}

export async function startOwnerChange(
  prisma: PrismaClient,
  input: {
    organizationId: string;
    actorUserId: string;
    /** Lower case already (the schema's). */
    email: string;
    reason: string;
    /** Which Owner is replaced; needed only when the center has one or more. */
    currentOwnerUserId?: string | null;
    outcome?: OwnerChangeOutcomeKey | null;
    role?: OwnerChangeRole | null;
    centerIds?: readonly string[];
    now?: Date;
  },
): Promise<OwnerChangeResult> {
  const now = input.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  if (!(await isPlatformAdminUser(prisma, input.actorUserId))) return { ok: false, error: "forbidden" };

  return prisma.$transaction(async (tx): Promise<OwnerChangeResult> => {
    if (!(await lockOwnerChange(tx, input.organizationId))) return { ok: false, error: "organizationNotFound" };
    const waiting = await tx.ownerChange.count({ where: { organizationId: input.organizationId, status: "PENDING" } });
    if (waiting > 0) return { ok: false, error: "changeWaiting" };

    const branches = await branchesOf(tx, input.organizationId);
    const live = branches.filter((branch) => !branch.deletedAt);
    const rows = await ownerRows(tx, live);
    if (rows.some((row) => row.user.email?.toLowerCase() === email)) return { ok: false, error: "alreadyOwner" };

    const ownerIds = [...new Set(rows.map((row) => row.userId))];
    let currentOwnerUserId: string | null = null;
    let outcome: OwnerChangeOutcomeKey | null = null;
    let role: OwnerChangeRole | null = null;
    let centerIds: string[] = [];
    if (ownerIds.length > 0) {
      currentOwnerUserId = input.currentOwnerUserId ?? (ownerIds.length === 1 ? ownerIds[0] : null);
      if (!currentOwnerUserId) return { ok: false, error: "pickOwner" };
      if (!ownerIds.includes(currentOwnerUserId)) return { ok: false, error: "ownerGone" };
      outcome = input.outcome ?? null;
      if (!outcome) return { ok: false, error: "pickOutcome" };
      if (outcome === "OTHER_ROLE") {
        role = input.role ?? null;
        if (!role) return { ok: false, error: "pickRole" };
        // Only this center's own branches count; anything else posted is dropped.
        centerIds = live.filter((branch) => input.centerIds?.includes(branch.id)).map((branch) => branch.id);
        if (centerIds.length === 0) return { ok: false, error: "pickBranch" };
      }
    }

    const home = homeBranch(
      branches,
      rows.filter((row) => row.userId === currentOwnerUserId).map((row) => row.centerId),
    );
    if (!home) return { ok: false, error: "noOpenBranch" };

    // Nobody owns it yet: this link replaces the invitation the first Owner
    // never used, at whichever branch it was made.
    let replaced = 0;
    if (ownerIds.length === 0) {
      for (const branch of branches) {
        const { count } = await tx.invitation.updateMany({
          where: scopedWhere(branch.id, { role: "OWNER" as const, status: "PENDING" as const }),
          data: { status: "REVOKED" },
        });
        replaced += count;
      }
    }

    const invitation = await tx.invitation.create({
      data: {
        centerId: home.id,
        email,
        role: "OWNER",
        token: newInvitationToken(),
        invitedBy: input.actorUserId,
        expiresAt: staffInviteExpiry(now),
        createdAt: now,
      },
      select: { id: true, token: true },
    });
    const change = await tx.ownerChange.create({
      data: {
        organizationId: input.organizationId,
        newOwnerEmail: email,
        invitationId: invitation.id,
        currentOwnerUserId,
        outcome,
        outcomeRole: role,
        outcomeCenterIds: centerIds,
        reason: input.reason.trim(),
        createdBy: input.actorUserId,
        createdAt: now,
      },
      select: { id: true },
    });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId,
      action: "platform.organization.owner.start",
      entityType: "Organization",
      entityId: input.organizationId,
      after: {
        ownerChangeId: change.id,
        currentOwnerUserId,
        outcome,
        role,
        centerIds,
        ...(replaced > 0 ? { invitationsRevoked: replaced } : {}),
      },
    });
    return { ok: true, id: change.id, token: invitation.token };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The change that waits, under the organization's lock — or null when it was closed meanwhile. */
async function waitingChange(tx: Tx, ownerChangeId: string, organizationId: string): Promise<OwnerChange | null> {
  if (!(await lockOwnerChange(tx, organizationId))) return null;
  return tx.ownerChange.findFirst({ where: { id: ownerChangeId, organizationId, status: "PENDING" } });
}

/** A new link for the same change (the old one ran out, or went to the wrong hands). The old link stops at once. */
export async function renewOwnerChangeLink(
  prisma: PrismaClient,
  input: { organizationId: string; ownerChangeId: string; actorUserId: string; now?: Date },
): Promise<OwnerChangeResult> {
  const now = input.now ?? new Date();
  if (!(await isPlatformAdminUser(prisma, input.actorUserId))) return { ok: false, error: "forbidden" };
  return prisma.$transaction(async (tx): Promise<OwnerChangeResult> => {
    const change = await waitingChange(tx, input.ownerChangeId, input.organizationId);
    if (!change) return { ok: false, error: "changeGone" };
    const branches = await branchesOf(tx, input.organizationId);
    const ownerAt = (await ownerRows(tx, branches.filter((branch) => !branch.deletedAt)))
      .filter((row) => row.userId === change.currentOwnerUserId)
      .map((row) => row.centerId);
    const home = homeBranch(branches, ownerAt);
    if (!home) return { ok: false, error: "noOpenBranch" };
    const invitation = await tx.invitation.update({
      where: { id: change.invitationId },
      data: { centerId: home.id, token: newInvitationToken(), expiresAt: staffInviteExpiry(now), status: "PENDING" },
      select: { token: true },
    });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId,
      action: "platform.organization.owner.renew",
      entityType: "Organization",
      entityId: input.organizationId,
      after: { ownerChangeId: change.id },
    });
    return { ok: true, id: change.id, token: invitation.token };
  }, WRITE_TRANSACTION_OPTIONS);
}

export async function cancelOwnerChange(
  prisma: PrismaClient,
  input: { organizationId: string; ownerChangeId: string; actorUserId: string; now?: Date },
): Promise<{ ok: true } | { ok: false; error: OwnerChangeError }> {
  const now = input.now ?? new Date();
  if (!(await isPlatformAdminUser(prisma, input.actorUserId))) return { ok: false, error: "forbidden" };
  return prisma.$transaction(async (tx) => {
    const change = await waitingChange(tx, input.ownerChangeId, input.organizationId);
    if (!change) return { ok: false, error: "changeGone" } as const;
    await tx.ownerChange.update({
      where: { id: change.id },
      data: { status: "CANCELLED", cancelledBy: input.actorUserId, cancelledAt: now },
    });
    await tx.invitation.update({ where: { id: change.invitationId }, data: { status: "REVOKED" } });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId,
      action: "platform.organization.owner.cancel",
      entityType: "Organization",
      entityId: input.organizationId,
      after: { ownerChangeId: change.id },
    });
    return { ok: true } as const;
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * **What happens when the new Owner accepts** — called by `acceptInvitationFor`
 * inside its transaction, under `lockOwnerChange`, after the invitation was
 * claimed and their OWNER membership written. False when the change is not
 * waiting any more: the caller rolls the whole accept back.
 */
export async function applyOwnerChange(
  tx: Tx,
  input: { ownerChangeId: string; newOwnerUserId: string; now: Date },
): Promise<boolean> {
  const { newOwnerUserId, now } = input;
  const claimed = await tx.ownerChange.updateMany({
    where: { id: input.ownerChangeId, status: "PENDING" },
    data: { status: "ACCEPTED", acceptedBy: newOwnerUserId, acceptedAt: now },
  });
  if (claimed.count !== 1) return false;
  const change = await tx.ownerChange.findUniqueOrThrow({ where: { id: input.ownerChangeId } });
  const branches = await branchesOf(tx, change.organizationId);

  // The rule this whole flow exists for, checked and not assumed: from here on
  // somebody is losing the role, and the new Owner must already hold it.
  const before = await ownerRows(tx, branches);
  if (!before.some((row) => row.userId === newOwnerUserId)) {
    throw new Error("A change of Owner may only be applied after the new Owner's membership is written");
  }

  const previous = change.currentOwnerUserId;
  // An Owner who stopped being one meanwhile (another Owner changed it) is left
  // as they are, and nobody replaces themselves.
  const applies = previous !== null && previous !== newOwnerUserId && before.some((row) => row.userId === previous);
  if (applies && change.outcome !== "STAYS_OWNER") {
    const ownedAt = before.find((row) => row.userId === previous)!.centerId;
    await movePreviousOwner(tx, { change, branches, userId: previous, ownedAt, now });
  }

  await writeAuditRow(tx, {
    centerId: null,
    actorUserId: newOwnerUserId,
    action: "platform.organization.owner.accept",
    entityType: "Organization",
    entityId: change.organizationId,
    after: {
      ownerChangeId: change.id,
      userId: newOwnerUserId,
      ...(applies ? { currentOwnerUserId: previous, outcome: change.outcome, role: change.outcomeRole, centerIds: change.outcomeCenterIds } : {}),
    },
  });

  // Every Owner hears who the new one is, the one who has just stopped too.
  const told = new Set([...before.map((row) => row.userId), ...(applies ? [previous] : [])]);
  told.delete(newOwnerUserId);
  await notify(
    tx,
    [...told].map((userId) => ({
      userId,
      kind: "OWNER_CHANGED" as const,
      centerId: null,
      payload: { organizationId: change.organizationId, userId: newOwnerUserId },
      dedupeKey: dedupeKeys.ownerChanged(change.id),
    })),
  );
  return true;
}

/** The Owner before: another role at the chosen branches, or out of the center's staff. */
async function movePreviousOwner(
  tx: Tx,
  input: { change: OwnerChange; branches: readonly OrgBranch[]; userId: string; /** A branch they are the Owner at. */ ownedAt: string; now: Date },
): Promise<void> {
  const { change, branches, userId, now } = input;
  // KayEdu decided it; the new Owner only said yes to their own role.
  const actorUserId = change.createdBy;
  const branchIds = branches.map((branch) => branch.id);
  const chosen = change.outcomeCenterIds.filter((id) => branchIds.includes(id));

  await withAccessNotices(
    tx,
    userId,
    async () => {
      const rows: Membership[] = [];
      for (const centerId of branchIds) {
        rows.push(...(await tx.membership.findMany({ where: scopedWhere(centerId, { userId, role: { not: "TEACHER" as const } }) })));
      }
      const target = change.outcome === "OTHER_ROLE" && change.outcomeRole && chosen.length > 0
        ? await holdOneRole(tx, { rows, role: change.outcomeRole, centerIds: chosen, userId, actorUserId, now })
        : null;

      for (const row of rows) {
        if (row.id === target || row.removedAt) continue;
        await tx.membership.updateMany({
          where: scopedWhere(row.centerId, { id: row.id }),
          data: { active: false, removedAt: now, removedBy: actorUserId },
        });
        const grants = await tx.membershipBranchGrant.deleteMany({ where: { membershipId: row.id } });
        await writeAuditRow(tx, {
          centerId: row.centerId,
          actorUserId,
          action: "membership.remove",
          entityType: "Membership",
          entityId: row.id,
          before: { role: row.role, active: row.active },
          after: { removedAt: now.toISOString(), branchGrantsRevoked: grants.count },
        });
      }
    },
    now,
  );

  // SEC-42, and the session cut-off of any lost role: what they left open must
  // not outlive it.
  await revokeInvitationsFrom(tx, {
    inviterUserId: userId,
    actorUserId,
    branchIds,
    auditCenterId: input.ownedAt,
  });
  await setSessionCutoff(tx, { userId, actorUserId, keepSessionId: null, reason: "roleChanged", now });
}

/**
 * One membership in the new role, and a branch grant for each other chosen
 * branch — how a Manager, Receptionist or Accountant reaches several branches
 * (M12). It sits where they were the Owner if that branch was chosen: that row
 * simply changes its role. Returns the membership's id.
 */
async function holdOneRole(
  tx: Tx,
  input: { rows: readonly Membership[]; role: Role; centerIds: readonly string[]; userId: string; actorUserId: string; now: Date },
): Promise<string> {
  const { rows, role, centerIds, userId, actorUserId, now } = input;
  const owner = rows.filter((row) => row.role === "OWNER" && row.active && !row.removedAt);
  const home = centerIds.find((id) => owner.some((row) => row.centerId === id)) ?? centerIds[0];
  const held = rows.find((row) => row.centerId === home && row.role === role);
  const converted = owner.find((row) => row.centerId === home);
  let membershipId: string;

  if (held) {
    membershipId = held.id;
    if (!held.active || held.removedAt) {
      await tx.membership.updateMany({
        where: scopedWhere(home, { id: held.id }),
        data: { active: true, joinedAt: held.joinedAt ?? now, removedAt: null, removedBy: null },
      });
      await writeAuditRow(tx, {
        centerId: home,
        actorUserId,
        action: "membership.activate",
        entityType: "Membership",
        entityId: held.id,
        before: { active: false },
        after: { active: true },
      });
    }
  } else if (converted) {
    membershipId = converted.id;
    await tx.membership.updateMany({ where: scopedWhere(home, { id: converted.id }), data: { role } });
    await writeAuditRow(tx, {
      centerId: home,
      actorUserId,
      action: "membership.role.change",
      entityType: "Membership",
      entityId: converted.id,
      before: { role: "OWNER" },
      after: { role },
    });
  } else {
    // A branch they held no row at: the name their own branch knows them by goes
    // with them, and no contact does.
    const known = owner[0];
    const created = await tx.membership.create({
      data: {
        userId,
        centerId: home,
        role,
        joinedAt: now,
        firstName: known?.firstName,
        lastName: known?.lastName,
        firstNameAr: known?.firstNameAr,
        lastNameAr: known?.lastNameAr,
      },
      select: { id: true },
    });
    membershipId = created.id;
    await writeAuditRow(tx, {
      centerId: home,
      actorUserId,
      action: "membership.create",
      entityType: "Membership",
      entityId: created.id,
      after: { userId, role, via: "ownerChange" },
    });
  }

  const others = centerIds.filter((id) => id !== home);
  await tx.membershipBranchGrant.deleteMany({ where: { membershipId, centerId: { notIn: [...others] } } });
  for (const centerId of others) {
    await grantMembershipBranch(tx, membershipId, centerId, actorUserId);
    await writeAuditRow(tx, {
      centerId: home,
      actorUserId,
      action: "membership.branch.grant",
      entityType: "Membership",
      entityId: membershipId,
      after: { centerId },
    });
  }
  return membershipId;
}

// ── What /admin/organizations/[id] shows ─────────────────────────────────────

export const CLOSED_OWNER_CHANGES_SHOWN = 5;
const UNUSED_INVITATION: InvitationStatus[] = ["PENDING", "EXPIRED"];

export type OwnerChangeView = Pick<
  OwnerChange,
  "id" | "newOwnerEmail" | "currentOwnerUserId" | "outcomeCenterIds" | "reason" | "status" | "createdAt" | "acceptedAt" | "cancelledAt"
> & {
  outcome: OwnerChangeOutcome | null;
  outcomeRole: Role | null;
  createdBy: string;
};

export type OrganizationOwnership = {
  owners: { userId: string; email: string | null; person: Prisma.UserGetPayload<{ select: typeof PERSON_NAME_SELECT }>; centerIds: string[]; since: Date | null }[];
  /** The first Owner's invitation, when nobody owns the center and no change waits. */
  founder: { email: string; expiresAt: Date; expired: boolean } | null;
  pending: (OwnerChangeView & { token: string; expiresAt: Date; link: "open" | "expired" | "branchClosed" }) | null;
  closed: OwnerChangeView[];
  people: Map<string, Prisma.UserGetPayload<{ select: typeof PERSON_NAME_SELECT }>>;
};

export async function organizationOwnership(
  db: PrismaClient,
  input: { organizationId: string; actorUserId: string; now?: Date },
): Promise<OrganizationOwnership | null> {
  const now = input.now ?? new Date();
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return null;
  const organization = await db.organization.findFirst({ where: { id: input.organizationId, ...PLATFORM_ORGANIZATION }, select: { id: true } });
  if (!organization) return null;
  const branches = await branchesOf(db, input.organizationId);
  const [rows, waiting, closed] = await Promise.all([
    ownerRows(db, branches.filter((branch) => !branch.deletedAt)),
    db.ownerChange.findFirst({
      where: { organizationId: input.organizationId, status: "PENDING" },
      include: { invitation: { select: { token: true, expiresAt: true, status: true, center: { select: { lifecycleState: true, deletedAt: true, kind: true } } } } },
    }),
    db.ownerChange.findMany({
      where: { organizationId: input.organizationId, status: { not: "PENDING" } },
      orderBy: { createdAt: "desc" },
      take: CLOSED_OWNER_CHANGES_SHOWN,
    }),
  ]);

  const byOwner = new Map<string, OrganizationOwnership["owners"][number]>();
  for (const row of rows) {
    const { id, email, ...person } = row.user;
    const owner = byOwner.get(id) ?? { userId: id, email, person, centerIds: [], since: row.joinedAt };
    owner.centerIds.push(row.centerId);
    byOwner.set(id, owner);
  }

  let founder: OrganizationOwnership["founder"] = null;
  if (byOwner.size === 0 && !waiting) {
    const invitations = await Promise.all(
      branches.map((branch) =>
        db.invitation.findFirst({
          where: scopedWhere(branch.id, { role: "OWNER" as const, status: { in: UNUSED_INVITATION } }),
          select: { email: true, expiresAt: true, status: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        }),
      ),
    );
    const last = invitations.filter((row) => row !== null).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (last) founder = { email: last.email, expiresAt: last.expiresAt, expired: last.status === "EXPIRED" || last.expiresAt < now };
  }

  // Who started, accepted and was replaced — read when shown (names are never stored on the record).
  const ids = [waiting, ...closed].flatMap((change) => (change ? [change.createdBy, change.acceptedBy, change.currentOwnerUserId, change.cancelledBy] : []));
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(ids.filter((id) => id !== null))] } },
    select: { id: true, ...PERSON_NAME_SELECT },
  });

  return {
    owners: [...byOwner.values()],
    founder,
    pending: waiting
      ? {
          ...waiting,
          token: waiting.invitation.token,
          expiresAt: waiting.invitation.expiresAt,
          link: !isAccessibleCenter(waiting.invitation.center)
            ? "branchClosed"
            : waiting.invitation.status !== "PENDING" || waiting.invitation.expiresAt < now
              ? "expired"
              : "open",
        }
      : null,
    closed,
    people: new Map(users.map(({ id, ...person }) => [id, person])),
  };
}
