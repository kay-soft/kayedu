import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: `check:admin` and the seed exercise this module
// directly, outside the Next.js runtime.
import { ADMIN_NOTE_MAX } from "../announcements.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { PLATFORM_ORGANIZATION } from "./platform.ts";
import { runInTransaction } from "./session-lifecycle.ts";

/**
 * **KayEdu's internal notes (Y22, D-Y22)** — text a platform admin keeps about
 * an organization (`/admin/organizations/[id]`) or a person (`/admin/users/[id]`).
 * The one module that reads or writes `AdminNote`, and every function re-checks
 * `isPlatformAdmin` first (the `lib/db/billing.ts` shape): a note is never read
 * by a branch, by the person, or by any centre-side or portal module.
 *
 * Add-only: there is no edit and no delete. Adding one is audited
 * `platform.note.create` with the note's id and its subject's id — **never the
 * text** (D-20); the text lives on the note.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const ADMIN_NOTE_AUDIT_ACTION = "platform.note.create";

/** The most notes one subject's page shows, newest first. */
const NOTES_CAP = 100;

export type AdminNoteSubject = { organizationId: string } | { userId: string };

/**
 * How many of KayEdu's notes name this account — a count only, never a note
 * (CP-B: the one place notes are read stays this module). Z13's account link
 * keeps an emptied account row while a note still refers to it.
 */
export function countAdminNotesOnUser(db: Prisma.TransactionClient | PrismaClient, userId: string): Promise<number> {
  return db.adminNote.count({ where: { userId } });
}

export type AdminNoteError = "forbidden" | "subjectNotFound" | "invalidNote";

export type AdminNoteRow = {
  id: string;
  body: string;
  createdAt: Date;
  author: { id: string; firstName: string; lastName: string };
};

const subjectWhere = (subject: AdminNoteSubject) =>
  "organizationId" in subject ? { organizationId: subject.organizationId } : { userId: subject.userId };

/** Adds a note about an organization (a centre organization only) or an account. */
export function addAdminNote(
  db: Db,
  input: { actorUserId: string | null | undefined; subject: AdminNoteSubject; body: string },
): Promise<{ ok: true; id: string } | { ok: false; error: AdminNoteError }> {
  return runInTransaction(db, async (tx) => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false as const, error: "forbidden" as const };
    const body = input.body.trim();
    if (body.length < 1 || body.length > ADMIN_NOTE_MAX) return { ok: false as const, error: "invalidNote" as const };
    const exists =
      "organizationId" in input.subject
        ? await tx.organization.findFirst({ where: { id: input.subject.organizationId, ...PLATFORM_ORGANIZATION }, select: { id: true } })
        : await tx.user.findUnique({ where: { id: input.subject.userId }, select: { id: true } });
    if (!exists) return { ok: false as const, error: "subjectNotFound" as const };
    const where = subjectWhere(input.subject);
    const note = await tx.adminNote.create({
      data: { ...where, body, authorId: input.actorUserId! },
      select: { id: true },
    });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId ?? null,
      action: ADMIN_NOTE_AUDIT_ACTION,
      entityType: "AdminNote",
      entityId: note.id,
      after: { organizationId: "organizationId" in where ? where.organizationId : null, userId: "userId" in where ? where.userId : null },
    });
    return { ok: true as const, id: note.id };
  });
}

/** A subject's notes, newest first. Platform admin only. */
export async function listAdminNotes(
  db: Db,
  input: { actorUserId: string | null | undefined; subject: AdminNoteSubject },
): Promise<{ ok: true; rows: AdminNoteRow[] } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const rows = await db.adminNote.findMany({
    where: subjectWhere(input.subject),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: NOTES_CAP,
    select: { id: true, body: true, createdAt: true, author: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
  });
  return { ok: true, rows };
}
