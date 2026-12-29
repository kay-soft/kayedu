import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: `check:admin` runs this outside the Next.js runtime.
import { BILLING_LIMITS } from "../billing.ts";
import { logBestEffort } from "../log.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { runInTransaction } from "./session-lifecycle.ts";
import { paymentProofUrl, removePaymentProofObject, storePaymentProof } from "./storage.ts";

/**
 * **What KayEdu keeps to remember a payment by (D-SUB-8)** — the one reader and
 * the one writer of `PlatformPaymentProof`: the picture of an InstaPay or
 * wallet transfer, a note ("cash, handed over at the branch"), or both.
 *
 * - KayEdu's own. It is never on the receipt and never shown to the payer;
 *   every function asks for a platform admin again.
 * - The payment never changes for it: `PlatformPayment` stays append-only. One
 *   may be added or removed at any time, a voided payment's too.
 * - Audited `platform.payment.proof.add` / `.remove` with "a picture" and "a
 *   note" as yes or no, never what they say (D-20).
 * - The picture is stored first and its row written after; a row that is
 *   refused takes its picture away again.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const PROOF_AUDIT_ACTIONS = { add: "platform.payment.proof.add", remove: "platform.payment.proof.remove" } as const;

export type ProofError = "forbidden" | "paymentNotFound" | "proofNotFound" | "proofRequired" | "proofNoteTooLong" | "proofsFull" | "storage";
export type ProofImage = { bytes: Uint8Array; type: string; extension: string };

/** The row alone: `imageKey` is a picture already stored. */
export function addPaymentProof(
  db: Db,
  input: { actorUserId: string | null | undefined; paymentId: string; imageKey: string | null; note: string | null },
): Promise<{ ok: true; id: string } | { ok: false; error: ProofError }> {
  const note = input.note?.trim() || null;
  return runInTransaction(db, async (tx): Promise<{ ok: true; id: string } | { ok: false; error: ProofError }> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    if (!input.imageKey && !note) return { ok: false, error: "proofRequired" };
    if (note && note.length > BILLING_LIMITS.proofNoteMax) return { ok: false, error: "proofNoteTooLong" };
    // One at a time for a payment, so two tabs can not pass the limit together.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "PlatformPayment" WHERE "id" = ${input.paymentId} FOR UPDATE`;
    if (locked.length === 0) return { ok: false, error: "paymentNotFound" };
    if ((await tx.platformPaymentProof.count({ where: { paymentId: input.paymentId } })) >= BILLING_LIMITS.proofsMax) return { ok: false, error: "proofsFull" };
    const row = await tx.platformPaymentProof.create({
      data: { paymentId: input.paymentId, imageKey: input.imageKey, note, addedById: input.actorUserId! },
      select: { id: true, payment: { select: { organizationId: true, teacherUserId: true } } },
    });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId ?? null,
      action: PROOF_AUDIT_ACTIONS.add,
      entityType: "PlatformPayment",
      entityId: input.paymentId,
      after: { ...row.payment, hasImage: input.imageKey !== null, hasNote: note !== null },
    });
    return { ok: true, id: row.id };
  });
}

/** Stores the picture, when there is one, and writes the row. */
export async function keepPaymentProof(
  db: Db,
  input: { actorUserId: string | null | undefined; paymentId: string; image: ProofImage | null; note: string | null },
): Promise<{ ok: true; id: string } | { ok: false; error: ProofError }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const imageKey = input.image ? await storePaymentProof(input.paymentId, input.image) : null;
  if (input.image && !imageKey) return { ok: false, error: "storage" };
  const kept = await addPaymentProof(db, { actorUserId: input.actorUserId, paymentId: input.paymentId, imageKey, note: input.note });
  if (!kept.ok && imageKey) await removePaymentProofObject(input.paymentId, imageKey).catch(logBestEffort("refused payment proof clean-up"));
  return kept;
}

export async function removePaymentProof(
  db: Db,
  input: { actorUserId: string | null | undefined; proofId: string },
): Promise<{ ok: true; paymentId: string } | { ok: false; error: ProofError }> {
  const removed = await runInTransaction(db, async (tx) => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false as const, error: "forbidden" as const };
    const proof = await tx.platformPaymentProof.findUnique({
      where: { id: input.proofId },
      select: { paymentId: true, imageKey: true, note: true, payment: { select: { organizationId: true, teacherUserId: true } } },
    });
    if (!proof || (await tx.platformPaymentProof.deleteMany({ where: { id: input.proofId } })).count !== 1) return { ok: false as const, error: "proofNotFound" as const };
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId ?? null,
      action: PROOF_AUDIT_ACTIONS.remove,
      entityType: "PlatformPayment",
      entityId: proof.paymentId,
      after: { ...proof.payment, hasImage: proof.imageKey !== null, hasNote: proof.note !== null },
    });
    return { ok: true as const, paymentId: proof.paymentId, imageKey: proof.imageKey };
  });
  if (!removed.ok) return removed;
  if (removed.imageKey) await removePaymentProofObject(removed.paymentId, removed.imageKey).catch(logBestEffort("removed payment proof clean-up"));
  return { ok: true, paymentId: removed.paymentId };
}

/** A short-lived link to one picture, for a platform admin; null for anyone else, and for a note. */
export async function paymentProofLink(db: Db, input: { actorUserId: string | null | undefined; proofId: string }): Promise<string | null> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return null;
  const proof = await db.platformPaymentProof.findUnique({ where: { id: input.proofId }, select: { paymentId: true, imageKey: true } });
  return proof?.imageKey ? paymentProofUrl(proof.paymentId, proof.imageKey) : null;
}
