import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports only: `npm run check:permissions` runs this module outside
// the Next.js runtime (the lib/db/staff-membership.ts pattern).
import type { Permission } from "../auth/permissions.ts";
import { logBestEffort } from "../log.ts";
import { localPersonName, type PersonNameFields, type PersonNameValues } from "../person-name.ts";
import { SIGNATURES_BUCKET, isPathInCenter } from "../storage-paths.ts";
import { writeAuditRow } from "./audit-row.ts";
import { ACCESSIBLE_CENTER, BRANCH_ONLY } from "./platform.ts";
import { staffMembershipFilter } from "./staff-filter.ts";
import { readSignatureImage, removeStoredObject, signedUrlFor, storeMembershipSignature } from "./storage.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Digital signatures (AA7, T29, D-AA7-2).** A centre staff member's signature
 * belongs to their `Membership` at one branch (`signatureKey`, like a
 * teacher's photo): a small trimmed PNG in the private `signatures` bucket. It
 * is printed beside "Paid by" on a payment slip and a session receipt, and
 * nowhere else; the teacher's line is always left blank for a pen.
 *
 * **One signature across a center's branches (AA14, A3, D-AA14-23 — D-AA7-7
 * re-decided).** `signaturesAt` answers whose picture prints at a branch: the
 * person's own membership there; else, in the **same organization**, their
 * OWNER membership's (an Owner reaches every branch); else their home
 * membership's when a branch grant gives them this branch. Never across
 * organizations. It is read, never copied: it is still changed only where it
 * is kept.
 *
 * **Who:** a person sets or removes **their own** at each of their branches; an
 * OWNER (`membership.role.assign`, ceiling-forced to OWNER) sets or removes
 * anyone's at their branch. A teacher has none, and KayEdu in support mode
 * touches none — a signature is a person's own mark.
 *
 * **Never kept on a record.** A slip reads the payer's signature when it is
 * printed and gets a 10-minute link (`signatureUrl`); the settlement stores no
 * copy, and neither the key nor the link is ever logged. Audited
 * `membership.signature.update` / `.remove` on the change's own transaction —
 * ids and flags only (D-20).
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type SignatureError =
  | "forbidden"
  | "notFound"
  | "signatureType"
  | "signatureTooLarge"
  | "signatureMissing"
  | "storage"
  | "mediaNotConnected"
  | "supportNoSignature";

export type SignatureResult = { ok: true } | { ok: false; error: SignatureError };

export type SignatureActor = {
  centerId: string;
  actorUserId: string;
  /** The actor's resolved permissions at this branch (`ctxCan` in the app, `can` in the gate). */
  can: (permission: Permission) => boolean;
  /** KayEdu in support mode. */
  support: boolean;
};

/** The file store, replaceable so the gate can test the rules without one. */
export type SignatureStore = {
  store: (centerId: string, membershipId: string, bytes: Uint8Array) => Promise<string | null>;
  remove: (centerId: string, key: string) => Promise<void>;
};

const STORE: SignatureStore = {
  store: storeMembershipSignature,
  remove: (centerId, key) => removeStoredObject(centerId, SIGNATURES_BUCKET, key),
};

/** The staff row at this branch the actor may change, or why not. */
async function editableMembership(db: Db, actor: SignatureActor, membershipId: string) {
  if (actor.support) return { ok: false, error: "supportNoSignature" } as const;
  const membership = await db.membership.findFirst({
    where: scopedWhere(actor.centerId, staffMembershipFilter({ id: membershipId })),
    select: { id: true, userId: true, active: true, signatureKey: true },
  });
  if (!membership) return { ok: false, error: "notFound" } as const;
  const own = membership.userId === actor.actorUserId && membership.active;
  if (!own && !actor.can("membership.role.assign")) return { ok: false, error: "forbidden" } as const;
  return { ok: true, membership, by: own ? "self" : "owner" } as const;
}

/** Deletes a replaced or removed object. A stray file is harmless, so a failure never fails the change. */
async function dropObject(store: SignatureStore, centerId: string, key: string | null, label: string) {
  if (key && isPathInCenter(centerId, key)) await store.remove(centerId, key).catch(logBestEffort(label));
}

/**
 * Stores the new picture first, then the key and its audit row commit
 * together, then the replaced picture is deleted — a dangling key is worse
 * than a stray file.
 */
export async function setMembershipSignature(
  db: PrismaClient,
  actor: SignatureActor,
  membershipId: string,
  file: File,
  store: SignatureStore = STORE,
): Promise<SignatureResult> {
  const found = await editableMembership(db, actor, membershipId);
  if (!found.ok) return found;
  const image = await readSignatureImage(file);
  if (!image.ok) return image;
  const key = await store.store(actor.centerId, membershipId, image.bytes);
  if (!key) return { ok: false, error: "storage" };

  const saved = await writeSignature(db, actor, found, key);
  await dropObject(store, actor.centerId, saved ? found.membership.signatureKey : key, "replaced signature clean-up");
  return saved ? { ok: true } : { ok: false, error: "notFound" };
}

export async function clearMembershipSignature(
  db: PrismaClient,
  actor: SignatureActor,
  membershipId: string,
  store: SignatureStore = STORE,
): Promise<SignatureResult> {
  const found = await editableMembership(db, actor, membershipId);
  if (!found.ok) return found;
  if (!found.membership.signatureKey) return { ok: true };
  if (!(await writeSignature(db, actor, found, null))) return { ok: false, error: "notFound" };
  await dropObject(store, actor.centerId, found.membership.signatureKey, "removed signature clean-up");
  return { ok: true };
}

function writeSignature(
  db: PrismaClient,
  actor: SignatureActor,
  found: { membership: { id: string; signatureKey: string | null }; by: "self" | "owner" },
  key: string | null,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    // Conditional on the key read above: two changes at once never leave a file nobody names.
    const { count } = await tx.membership.updateMany({
      where: scopedWhere(
        actor.centerId,
        staffMembershipFilter({ id: found.membership.id, signatureKey: found.membership.signatureKey }),
      ),
      data: { signatureKey: key },
    });
    if (count !== 1) return false;
    await writeAuditRow(tx, {
      centerId: actor.centerId,
      actorUserId: actor.actorUserId,
      action: key ? "membership.signature.update" : "membership.signature.remove",
      entityType: "Membership",
      entityId: found.membership.id,
      before: { hadSignature: found.membership.signatureKey !== null },
      after: { hasSignature: key !== null, by: found.by },
    });
    return true;
  });
}

/**
 * A 10-minute link to one branch's signature, for the page being rendered
 * now. Null when there is none, when the key is not this branch's, or when the
 * store cannot answer — the line is then left blank.
 */
export async function signatureUrl(centerId: string, key: string | null | undefined): Promise<string | null> {
  if (!key || !isPathInCenter(centerId, key)) return null;
  return (await signedUrlFor(centerId, SIGNATURES_BUCKET, key).catch(logBestEffort("signature link"))) ?? null;
}

export type OwnSignatureRow = {
  membershipId: string;
  centerId: string;
  center: { name: string; nameEn: string | null };
  role: "OWNER" | "MANAGER" | "RECEPTIONIST" | "ACCOUNTANT";
  signatureKey: string | null;
  /** AA14 (A3) — set on an Owner's one signature for the whole center: it is used at every branch of this organization. */
  usedAcross: { name: string; nameEn: string | null } | null;
};

/**
 * The signed-in person's own active staff memberships (Account → Signature).
 * Their rows only. An Owner's one signature comes first, once per organization
 * (`usedAcross`): the OWNER membership `signaturesAt` answers with — a signed
 * one before an unsigned one, then the oldest. Every other membership is a
 * row of its own branch, and wins there.
 */
export async function ownSignatureRows(db: Db, userId: string): Promise<OwnSignatureRow[]> {
  const rows = await db.membership.findMany({
    where: { ...staffMembershipFilter({ userId, active: true }), center: ACCESSIBLE_CENTER },
    select: {
      id: true,
      centerId: true,
      role: true,
      signatureKey: true,
      center: { select: { name: true, nameEn: true, organization: { select: { id: true, name: true, nameEn: true } } } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const across = new Map<string, string>();
  for (const signedOnly of [true, false]) {
    for (const row of rows) {
      const organizationId = row.center.organization.id;
      if (row.role !== "OWNER" || across.has(organizationId) || (signedOnly && row.signatureKey === null)) continue;
      across.set(organizationId, row.id);
    }
  }
  return rows
    .map(({ id, role, center: { organization, ...center }, ...row }) => ({
      ...row,
      center,
      membershipId: id,
      role: role as OwnSignatureRow["role"],
      usedAcross:
        across.get(organization.id) === id ? { name: organization.name, nameEn: organization.nameEn } : null,
    }))
    .sort(
      (a, b) =>
        Number(b.usedAcross !== null) - Number(a.usedAcross !== null) || a.center.name.localeCompare(b.center.name),
    );
}

/** Whether this person has any signature of their own to keep (Account's Signature tab, BUG9): the rows of `ownSignatureRows`, counted. */
export async function hasSignatureRow(db: Db, userId: string): Promise<boolean> {
  return (await db.membership.count({ where: { ...staffMembershipFilter({ userId, active: true }), center: ACCESSIBLE_CENTER } })) > 0;
}

/** A signature and the branch whose membership keeps it (its link is made for that branch). */
export type SignatureAt = { key: string; centerId: string; center: { name: string; nameEn: string | null } };

/**
 * Whose picture prints for each of these people at one branch (D-AA14-23): the
 * signature on their membership **here**; else, in the same organization, on
 * their OWNER membership; else on their home membership when a
 * `MembershipBranchGrant` gives them this branch. Nobody else is in the answer:
 * their line stays blank. A removed membership's never counts; an active one
 * comes first. Never across organizations, never a workspace's.
 */
export async function signaturesAt(db: Db, centerId: string, userIds: readonly string[]): Promise<Map<string, SignatureAt>> {
  const found = new Map<string, SignatureAt>();
  if (userIds.length === 0) return found;
  const here = await db.center.findUnique({ where: { id: centerId }, select: { organizationId: true } });
  if (!here) return found;
  const sameCenter = { organizationId: here.organizationId, ...BRANCH_ONLY };
  const rows = await db.membership.findMany({
    where: {
      ...staffMembershipFilter({ userId: { in: [...userIds] }, signatureKey: { not: null } }),
      OR: [
        { centerId },
        { role: "OWNER" as const, center: sameCenter },
        { center: sameCenter, branchGrants: { some: { centerId } } },
      ],
    },
    select: { userId: true, centerId: true, role: true, signatureKey: true, center: { select: { name: true, nameEn: true } } },
    orderBy: [{ active: "desc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  const rank = (row: (typeof rows)[number]) => (row.centerId === centerId ? 0 : row.role === "OWNER" ? 1 : 2);
  for (const wanted of [0, 1, 2]) {
    for (const row of rows) {
      if (rank(row) !== wanted || row.signatureKey === null || found.has(row.userId)) continue;
      found.set(row.userId, { key: row.signatureKey, centerId: row.centerId, center: row.center });
    }
  }
  return found;
}

export type BranchOwnerElsewhere = {
  userId: string;
  user: PersonNameFields;
  homeBranch: { name: string; nameEn: string | null };
};

/**
 * Users & Roles at a sibling branch (AA14, A3): the Owners of this branch's
 * organization who have no staff membership here — they reach it all the same,
 * and sign its papers. Their name and home branch only; read-only.
 */
export async function ownersFromOtherBranches(db: Db, centerId: string): Promise<BranchOwnerElsewhere[]> {
  const here = await db.center.findUnique({ where: { id: centerId }, select: { organizationId: true } });
  if (!here) return [];
  const [owners, members] = await Promise.all([
    db.membership.findMany({
      where: {
        ...staffMembershipFilter({ active: true }),
        role: "OWNER" as const,
        centerId: { not: centerId },
        center: { organizationId: here.organizationId, ...ACCESSIBLE_CENTER },
      },
      select: {
        userId: true,
        user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
        center: { select: { name: true, nameEn: true } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db.membership.findMany({ where: scopedWhere(centerId, staffMembershipFilter({})), select: { userId: true } }),
  ]);
  const seen = new Set(members.map((member) => member.userId));
  return owners.flatMap(({ userId, user, center }) => {
    if (seen.has(userId)) return [];
    seen.add(userId);
    return [{ userId, user, homeBranch: center }];
  });
}

export type Payer = {
  name: PersonNameValues;
  signatureKey: string | null;
  /** The branch that keeps the signature — this one, or a sibling of the same organization (`signaturesAt`). */
  signatureCenterId: string | null;
};

/**
 * Who paid a teacher, as this branch's papers show them: the branch's own name
 * for them (rule 4) and their signature as `signaturesAt` resolves it. Someone
 * with none — or whose membership an Owner removed — has a blank line.
 */
export async function payerAt(db: Db, centerId: string, userId: string): Promise<Payer | null> {
  const [memberships, user, signatures] = await Promise.all([
    db.membership.findMany({
      where: scopedWhere(centerId, { userId }),
      select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
    }),
    db.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } }),
    signaturesAt(db, centerId, [userId]),
  ]);
  if (!user) return null;
  const signature = signatures.get(userId);
  return {
    name: localPersonName(memberships[0] ?? { firstName: null, lastName: null }, user),
    signatureKey: signature?.key ?? null,
    signatureCenterId: signature?.centerId ?? null,
  };
}

/** The payer's signature as a link for the page being printed now, made for the branch that keeps it. */
export async function payerSignatureUrl(payer: Payer | null | undefined): Promise<string | null> {
  return payer?.signatureCenterId ? signatureUrl(payer.signatureCenterId, payer.signatureKey) : null;
}

/** Who paid this session's teacher share: the PAID settlement holding it (its own, or a legacy period), else null. */
export async function sessionPayer(db: Db, centerId: string, sessionId: string): Promise<Payer | null> {
  const settlement =
    (await db.settlement.findFirst({
      where: scopedWhere(centerId, { sessionId, status: "PAID" as const }),
      select: { paidBy: true },
    })) ??
    (
      await db.settlementClaim.findFirst({
        where: scopedWhere(centerId, { releasedAt: null, payment: { centerId, sessionId }, settlement: { status: "PAID" as const } }),
        select: { settlement: { select: { paidBy: true } } },
      })
    )?.settlement;
  return settlement?.paidBy ? payerAt(db, centerId, settlement.paidBy) : null;
}
