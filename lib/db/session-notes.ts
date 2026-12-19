import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:student-portal` and
// `npm run check:assistants` call this module outside the Next.js runtime.
import { sessionStartsAt } from "../expected-at.ts";
import { DEFAULT_TIMEZONE } from "../scheduling.ts";
import { assistantMayAt } from "./assistant-acting.ts";
import { writeAuditRow } from "./audit-row.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { assertWorkspaceWritable, resolveWorkspaceAccess, workspaceCan } from "./workspaces.ts";

/**
 * AA12 (T36, D-AA12-1–D-AA12-4) — the **note for students** on a session
 * (`Session.studentNote`), the one writer. `Session.description` stays the
 * branch-internal "Note for the branch" (Z9) and is never touched here.
 *
 * - **Who.** The session's own teacher (at a branch, or as the owner of a
 *   PERSONAL workspace — premium now and not archived, like every workspace
 *   write); branch staff holding `session.manage` (the caller checks the cell
 *   on its resolved context; never in a workspace); and (OD-19, decided here)
 *   an assistant of that teacher granted `assessments.manage` — the key the
 *   Co-teacher preset adds — on the teacher's behalf (rule 14: actor = the
 *   assistant, `onBehalfOfUserId` = the teacher), never wider than the teacher.
 * - **When.** Until the session starts — its date and start time in its own
 *   frozen timezone (D-14) — and only while it is open: never on a cancelled,
 *   moved-away or closed session. After that it is read-only for everyone.
 * - **What.** Trimmed; empty clears it; at most 500 characters (also a
 *   database CHECK). An unchanged note writes nothing.
 * - **Audit.** `session.studentNote.update`, ids, booleans and a length only —
 *   never the text (D-20), on the write's own transaction.
 *
 * No notice is written (T36: "not a notification, just a mark").
 */


export const STUDENT_NOTE_MAX = 500;

export type StudentNoteActor =
  /** The session's own teacher — at a branch (an ACTIVE TEACHER there, resolved by the caller) or the workspace's owner. */
  | { kind: "TEACHER"; userId: string }
  /** Branch staff: the caller has checked `session.manage` on its resolved context. Refused in a workspace. */
  | { kind: "STAFF"; userId: string }
  /** An assistant acting for `teacherUserId` (rule 14). */
  | { kind: "ASSISTANT"; userId: string; teacherUserId: string };

export type StudentNoteError =
  | "notFound"
  | "forbidden"
  | "started"
  | "notEditable"
  | "tooLong"
  | "premiumRequired"
  | "workspaceArchived";

export type StudentNoteResult = { ok: true; changed: boolean } | { ok: false; error: StudentNoteError };

type NoteSession = {
  date: Date;
  startTime: string;
  status: string;
  rescheduledToId: string | null;
  closedAt: Date | null;
  timezone: string | null;
};

/**
 * Why the note can no longer be written, or null while it can: `notEditable`
 * for a cancelled, moved-away or closed session; `started` from its start in
 * its own frozen timezone (the centre's only for a row without one). Pure: the
 * pages ask it to choose between the form and the read-only text, the writer
 * asks it again inside its transaction.
 */
export function studentNoteLock(session: NoteSession, centreZone: string, now: Date): "started" | "notEditable" | null {
  if (session.status === "CANCELLED" || session.rescheduledToId !== null || session.closedAt !== null) return "notEditable";
  const zone = session.timezone ?? centreZone;
  return now.getTime() >= sessionStartsAt(session, zone).getTime() ? "started" : null;
}

/** The note as stored: trimmed, empty → null; or "tooLong". */
export function normalizeStudentNote(raw: string | null | undefined): { ok: true; note: string | null } | { ok: false; error: "tooLong" } {
  const note = (raw ?? "").trim();
  if (note.length > STUDENT_NOTE_MAX) return { ok: false, error: "tooLong" };
  return { ok: true, note: note === "" ? null : note };
}

/** Whose authority the write stands on, or why it is refused. Inside the transaction. */
async function authorize(
  tx: Prisma.TransactionClient,
  centerId: string,
  session: { teacherId: string; centerKind: string },
  actor: StudentNoteActor,
  now: Date,
): Promise<StudentNoteError | null> {
  const workspace = session.centerKind === "PERSONAL";
  if (actor.kind === "STAFF") return workspace ? "forbidden" : null;

  const teacherUserId = actor.kind === "TEACHER" ? actor.userId : actor.teacherUserId;
  // Only the session's own teacher (or their assistant): another teacher's session is not found.
  if (session.teacherId !== teacherUserId) return "notFound";
  if (actor.kind === "ASSISTANT") {
    const allowed = await assistantMayAt(tx, {
      assistantUserId: actor.userId,
      teacherUserId: actor.teacherUserId,
      centerId,
      permission: "assessments.manage",
      now,
    });
    if (!allowed) return "forbidden";
  }
  if (!workspace) return null;
  // A workspace write: the owner's own session capability, premium now and not archived — whoever writes.
  const access = await resolveWorkspaceAccess(tx, teacherUserId, centerId);
  if (!access || !workspaceCan({ workspace: access }, "workspace.sessions.manage")) return "forbidden";
  const writable = await assertWorkspaceWritable(tx, access, now);
  return writable.ok ? null : writable.error;
}

/**
 * Writes (or clears) the note for students. `centerId` is the caller's resolved
 * branch or workspace — never a posted id taken on trust — and the session is
 * found there only (rule 1). One transaction: the row lock, the checks, the
 * write and its audit row.
 */
export async function setSessionStudentNote(
  db: PrismaClient,
  input: { centerId: string; sessionId: string; actor: StudentNoteActor; note: string | null; now?: Date },
): Promise<StudentNoteResult> {
  const now = input.now ?? new Date();
  const normalized = normalizeStudentNote(input.note);
  if (!normalized.ok) return { ok: false, error: normalized.error };
  const { centerId, sessionId, actor } = input;

  return db.$transaction(async (tx): Promise<StudentNoteResult> => {
    await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${sessionId} AND "centerId" = ${centerId} FOR UPDATE`;
    const session = await tx.session.findFirst({
      where: scopedWhere(centerId, { id: sessionId }),
      select: {
        teacherId: true,
        date: true,
        startTime: true,
        status: true,
        rescheduledToId: true,
        closedAt: true,
        timezone: true,
        studentNote: true,
        center: { select: { kind: true, settings: { select: { timezone: true } } } },
      },
    });
    if (!session) return { ok: false, error: "notFound" };

    const refused = await authorize(tx, centerId, { teacherId: session.teacherId, centerKind: session.center.kind }, actor, now);
    if (refused) return { ok: false, error: refused };
    const lock = studentNoteLock(session, session.center.settings?.timezone ?? DEFAULT_TIMEZONE, now);
    if (lock) return { ok: false, error: lock };

    if ((session.studentNote ?? null) === normalized.note) return { ok: true, changed: false };

    await tx.session.updateMany({
      where: scopedWhere(centerId, { id: sessionId }),
      data: { studentNote: normalized.note, studentNoteBy: actor.userId, studentNoteAt: now },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.userId,
      onBehalfOfUserId: actor.kind === "ASSISTANT" ? actor.teacherUserId : null,
      action: "session.studentNote.update",
      entityType: "Session",
      entityId: sessionId,
      // D-20: whether there was a note and how long it is now — never the text.
      before: { hadNote: session.studentNote !== null },
      after: { hasNote: normalized.note !== null, length: normalized.note?.length ?? 0 },
    });
    return { ok: true, changed: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** Whether a session read carries a note for students — the schedule's dot. */
export function hasStudentNote(session: { studentNote?: string | null }): boolean {
  return typeof session.studentNote === "string" && session.studentNote.trim() !== "";
}

