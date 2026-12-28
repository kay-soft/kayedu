import type { AttendanceStatus, Prisma, PrismaClient } from "@prisma/client";

import { sessionLabelSelect } from "../session-label.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Who an exam or homework is for** — the one rule (BUG7, D-BUG7-4), asked by a
 * student's every step (start, resume, read, save, "still here", submit, the
 * result), by the notices and by the teacher's results alike.
 *
 * - **Not attached to an exam session** (as before): the students with an ACTIVE
 *   enrolment in its class. Whoever already started keeps their own attempt.
 * - **Attached to one** (`Assessment.examSessionId`): the students **checked in**
 *   to that very session — Present or Late on its roster — and nobody else.
 *   Being enrolled in the class opens nothing; not being enrolled closes
 *   nothing. A check-in taken back closes it again, a started attempt too.
 *
 * Nothing else about an exam changes with it: the window, the clock, the
 * grading and what is revealed when are lib/assessments.ts's, the same for both.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Checked in: on the session's roster as Present or Late. */
export const CHECKED_IN_STATUSES: AttendanceStatus[] = ["PRESENT", "LATE"];

const ACTIVE = "ACTIVE" as const;

/** What the rule needs to know of the row. */
export type AssessmentPlace = { classGroupId: string | null; examSessionId: string | null };

/** One student: their profile here, or any profile that matches (the notices ask by account). */
type Who = { studentProfileId: string } | { studentProfile: Prisma.StudentProfileWhereInput };

/** The class is running — or there is no class, on the online exam of a one-time exam session. */
const CLASS_RUNNING = { OR: [{ classGroupId: null }, { classGroup: { active: true } }] } satisfies Prisma.AssessmentWhereInput;

/**
 * The rule as a `where`. `orStarted` adds, on an exam that is not attached, the
 * student's own attempt: leaving the class later does not hide a result.
 * The caller scopes it (rule 1) and asks for PUBLISHED.
 */
export function audienceWhere(who: Who, options: { orStarted?: boolean } = {}): Prisma.AssessmentWhereInput {
  const enrolled: Prisma.AssessmentWhereInput = { classGroup: { enrollments: { some: { ...who, status: ACTIVE } } } };
  return {
    AND: [
      CLASS_RUNNING,
      {
        OR: [
          { examSessionId: null, OR: options.orStarted ? [enrolled, { attempts: { some: who } }] : [enrolled] },
          { examSession: { attendees: { some: { ...who, attendanceStatus: { in: CHECKED_IN_STATUSES } } } } },
        ],
      },
    ],
  };
}

/** The rule for one student on one row, inside a transaction. The class's own state is the caller's. */
export async function inAudience(db: Db, centerId: string, place: AssessmentPlace, studentProfileId: string): Promise<boolean> {
  if (place.examSessionId) {
    const row = await db.sessionAttendee.findFirst({
      where: { ...checkedInWhere(centerId, [place.examSessionId]), studentProfileId },
      select: { id: true },
    });
    return row !== null;
  }
  if (!place.classGroupId) return false;
  const row = await db.enrollment.findFirst({
    where: scopedWhere(centerId, { studentProfileId, classGroupId: place.classGroupId, status: ACTIVE }),
    select: { id: true },
  });
  return row !== null;
}

/** The roster rows of students checked in to these sessions. */
export function checkedInWhere(centerId: string, sessionIds: readonly string[]) {
  return scopedWhere(centerId, {
    sessionId: { in: [...sessionIds] },
    studentProfileId: { not: null },
    attendanceStatus: { in: CHECKED_IN_STATUSES },
  });
}

/** ACTIVE enrolments of active students: a deactivated profile cannot start (D-W31). */
export function activeEnrolmentWhere(centerId: string, classGroupIds: readonly string[]) {
  return scopedWhere(centerId, {
    classGroupId: { in: [...classGroupIds] },
    status: ACTIVE,
    studentProfile: { active: true },
  });
}

/**
 * What the exam session of a one-time one is called — read with a row's
 * `examSession`, for `assessmentPlaceLabel` (lib/session-label.ts).
 */
export function examSessionLabelSelect(centerId: string) {
  const { title, subject, grade, educationSystem } = sessionLabelSelect(centerId);
  return { title, subject, grade, educationSystem } as const;
}
