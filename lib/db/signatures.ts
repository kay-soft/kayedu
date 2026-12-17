import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports only: `npm run check:permissions` runs this module outside
// the Next.js runtime (the lib/db/staff-membership.ts pattern).
import type { Permission } from "../auth/permissions.ts";
import { logBestEffort } from "../log.ts";
import { localPersonName, type PersonNameValues } from "../person-name.ts";
import { SIGNATURES_BUCKET, isPathInCenter } from "../storage-paths.ts";
import { writeAuditRow } from "./audit-row.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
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
};

/** The signed-in person's own active staff memberships (Account → Signature), by branch. Their rows only. */
export async function ownSignatureRows(db: Db, userId: string): Promise<OwnSignatureRow[]> {
  const rows = await db.membership.findMany({
    where: { ...staffMembershipFilter({ userId, active: true }), center: ACCESSIBLE_CENTER },
    select: { id: true, centerId: true, role: true, signatureKey: true, center: { select: { name: true, nameEn: true } } },
    orderBy: [{ center: { name: "asc" } }, { role: "asc" }],
  });
  return rows.map(({ id, role, ...row }) => ({ ...row, membershipId: id, role: role as OwnSignatureRow["role"] }));
}

export type Payer = { name: PersonNameValues; signatureKey: string | null };

/**
 * Who paid a teacher, as this branch's papers show them: the branch's own name
 * for them (rule 4), and the signature on their staff membership **here** — an
 * active one first. Someone whose access comes from another branch has no
 * membership here, so no signature: a blank line. Nor has one an Owner removed.
 */
export async function payerAt(db: Db, centerId: string, userId: string): Promise<Payer | null> {
  const [memberships, user] = await Promise.all([
    db.membership.findMany({
      where: scopedWhere(centerId, { userId }),
      select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, role: true, removedAt: true, signatureKey: true },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
    }),
    db.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } }),
  ]);
  if (!user) return null;
  const signed = memberships.find((row) => row.role !== "TEACHER" && row.removedAt === null && row.signatureKey !== null);
  return {
    name: localPersonName(memberships[0] ?? { firstName: null, lastName: null }, user),
    signatureKey: signed?.signatureKey ?? null,
  };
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
