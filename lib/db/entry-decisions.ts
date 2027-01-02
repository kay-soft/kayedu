import type { AssessmentType, EntryOutcome, Prisma, PrismaClient, SessionAttendee } from "@prisma/client";

// Relative imports on purpose — `npm run check:required` runs this module
// outside the Next.js runtime.
import { ENTRY_QUESTION_MS } from "../limits.ts";
import { logBestEffort } from "../log.ts";
import { answerInTime, entryAbout, type EntryQuestion } from "../required-entry.ts";
import { createAttendance, findAttendee, recheckInAttendee, SessionClosedError, type RecheckInResult } from "./attendance.ts";
import { writeAuditRow } from "./audit-row.ts";
import { entryQuestion, type EntrySession } from "./required-entry.ts";
import { ensureSessionOpenOrAutoClose, WRITE_TRANSACTION_OPTIONS, type SessionClosedReason } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **What the door answers** (ADD5, D-ADD5-6, -7) — the one writer, for the desk,
 * the session's page, a private workspace and its assistant alike. Every caller
 * has checked who is asking; this checks the question itself again, under the
 * session's lock.
 *
 * - **Let in anyway**: the ordinary check-in (`createAttendance`,
 *   `recheckInAttendee`) with one row beside it that says so, in one transaction.
 *   The payment follows as for any check-in, and is not touched here.
 * - **Not let in**: that row alone. No attendance, no payment.
 *
 * One row for each student and session, the last answer. A check-in stamps
 * `cameInAt` on it (in the check-in's own statement), and a refusal with that
 * stamp counts for nothing.
 */

type Tx = Prisma.TransactionClient;

type Who = {
  centerId: string;
  session: EntrySession;
  studentProfileId: string;
  actorUserId: string;
  /** Rule 14: the teacher an assistant acts for. */
  onBehalfOfUserId?: string | null;
  now: Date;
};

async function decide(tx: Tx, who: Who, outcome: EntryOutcome, about: AssessmentType): Promise<void> {
  const { centerId, session, studentProfileId, actorUserId, now } = who;
  const answer = { outcome, about, decidedBy: actorUserId, decidedAt: now, cameInAt: outcome === "ALLOWED" ? now : null };
  await tx.sessionEntryDecision.upsert({
    where: { sessionId_studentProfileId: { sessionId: session.id, studentProfileId }, centerId },
    create: { centerId, sessionId: session.id, studentProfileId, ...answer },
    update: answer,
  });
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    onBehalfOfUserId: who.onBehalfOfUserId ?? null,
    action: outcome === "ALLOWED" ? "attendance.entry.allowed" : "attendance.entry.refused",
    entityType: "Session",
    entityId: session.id,
    after: { studentProfileId, about },
  });
}

/**
 * The question, or null — also when it was late or failed (D-ADD5-6: this never
 * stops a queue). The wait is short and the reason goes to the log, ids only.
 */
export function askAtDoor(
  db: PrismaClient,
  input: { centerId: string; session: EntrySession; studentProfileId: string; now: Date },
  withinMs: number = ENTRY_QUESTION_MS,
): Promise<EntryQuestion | null> {
  // A stub or a closed pool may throw before it returns a promise: that is a failure too.
  const question = Promise.resolve().then(() => entryQuestion(db, input));
  return answerInTime(question, withinMs, logBestEffort("required-entry"));
}

export type LetInResult = { ok: true; attendee: SessionAttendee } | { ok: false; error: "studentInactive" } | Exclude<RecheckInResult, { ok: true }>;

/**
 * "Let in anyway": the check-in, and the answer beside it. `checkIn` is what
 * would run without the question; it is given the transaction. A session that
 * closed meanwhile comes back as an answer, not as a throw, so that the close it
 * caused is kept.
 */
export async function letInAnyway(
  db: PrismaClient,
  who: Who & { about: AssessmentType },
  checkIn:
    | { recheck: { attendeeId: string; arrivedLate?: boolean } }
    | { create: Omit<Parameters<typeof createAttendance>[1], "recordedBy" | "centerId" | "sessionId" | "studentProfileId">; arrivedLate?: boolean },
): Promise<LetInResult> {
  const { centerId, session, studentProfileId, actorUserId, now } = who;
  return db.$transaction(async (tx): Promise<LetInResult> => {
    let attendee: SessionAttendee;
    if ("recheck" in checkIn) {
      const again = await recheckInAttendee(
        tx,
        { centerId, attendeeId: checkIn.recheck.attendeeId, recordedBy: actorUserId },
        { now, onBehalfOfUserId: who.onBehalfOfUserId ?? null, arrivedLate: checkIn.recheck.arrivedLate },
      );
      if (!again.ok) return again;
      attendee = again.attendee;
    } else {
      try {
        attendee = await createAttendance(
          tx,
          { centerId, sessionId: session.id, studentProfileId, recordedBy: actorUserId, ...checkIn.create },
          { now, arrivedLate: checkIn.arrivedLate },
        );
      } catch (error) {
        if (error instanceof SessionClosedError) return { ok: false, error: error.reason };
        throw error;
      }
    }
    await decide(tx, who, "ALLOWED", who.about);
    return { ok: true, attendee };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type RefuseEntryResult =
  | { ok: true; changed: boolean }
  /** `entryNotNeeded`: they did it meanwhile, or it is not required any more. */
  | { ok: false; error: SessionClosedReason | "studentInactive" | "notFound" | "alreadyCheckedIn" | "entryNotNeeded" };

/**
 * "Not let in" (D-ADD5-7). Asked again under the session's exclusive lock, which
 * a check-in at another desk waits for (it takes the shared one): if they are in
 * already, or have done it, nothing is written. A second press changes nothing.
 */
export async function refuseEntry(db: PrismaClient, who: Who): Promise<RefuseEntryResult> {
  const { centerId, session, studentProfileId, now } = who;
  return db.$transaction(async (tx): Promise<RefuseEntryResult> => {
    const gate = await ensureSessionOpenOrAutoClose(tx, session.id, centerId, now, { exclusive: true });
    if (gate.status === "missing") return { ok: false, error: "notFound" };
    if (gate.status === "refused") return { ok: false, error: gate.reason };
    const row = await findAttendee(tx, centerId, session.id, studentProfileId);
    if (row && row.attendanceStatus !== "ABSENT") return { ok: false, error: "alreadyCheckedIn" };
    const question = await entryQuestion(tx, { centerId, session, studentProfileId, now });
    if (!question) return { ok: false, error: "entryNotNeeded" };
    const before = await tx.sessionEntryDecision.findFirst({
      where: scopedWhere(centerId, { sessionId: session.id, studentProfileId }),
      select: { outcome: true, cameInAt: true },
    });
    if (before?.outcome === "REFUSED" && before.cameInAt === null) return { ok: true, changed: false };
    await decide(tx, who, "REFUSED", entryAbout(question.missing));
    return { ok: true, changed: true };
  }, WRITE_TRANSACTION_OPTIONS);
}
