import type { PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:fast-attendance` runs this module
// directly, outside the Next.js runtime (docs/02 §5).
import type { PersonNameValues } from "../person-name.ts";
import { timeOf } from "../room-times.ts";
import { parseTimeToMinutes, todayInTimezone, type ConflictAgreement } from "../scheduling.ts";
import {
  createOneOffSession,
  type CreateManualSessionResult,
  type OneOffSessionInput,
} from "./class-sessions.ts";
import { addTeacherMembership } from "./teacher-membership.ts";

/**
 * **Quick session (ADD8, D-ADD8-8)** — the one-time session of a teacher who is
 * at the door now: today, from a start time, for a length. It is
 * `createOneOffSession` and nothing else, so the clash, the opening hours, the
 * rooms, the holiday, the price and the cut are asked and stored as on New
 * session, with the same audit row.
 *
 * Its teacher may be **new, with a name only**: an ordinary teacher of the
 * branch, added by the one teacher writer (`addTeacherMembership`) on the
 * session's own transaction, with no phone, email or login. Nothing is looked up
 * or linked by a name (CLAUDE.md rule 4), and a refused session adds nobody.
 */

export type QuickSessionInput = Omit<OneOffSessionInput, "teacherId" | "date" | "endTime" | "revision"> & {
  teacher: { userId: string } | { name: PersonNameValues };
  lengthMinutes: number;
};

export type QuickSessionResult =
  | CreateManualSessionResult
  /** It would run past midnight, and a session is one day's. */
  | { ok: false; error: "quickPastMidnight" };

const DAY_MINUTES = 24 * 60;

export async function createQuickSession(
  db: PrismaClient,
  centerId: string,
  input: QuickSessionInput,
  options: ConflictAgreement & { actorUserId: string; timeZone: string; locale: string; now?: Date },
): Promise<QuickSessionResult> {
  const now = options.now ?? new Date();
  const { teacher, lengthMinutes, ...session } = input;
  const end = parseTimeToMinutes(session.startTime) + lengthMinutes;
  if (end >= DAY_MINUTES) return { ok: false, error: "quickPastMidnight" };

  const slot: OneOffSessionInput = {
    ...session,
    date: todayInTimezone(options.timeZone, now),
    endTime: timeOf(end),
    teacherId: "userId" in teacher ? teacher.userId : "",
  };
  return createOneOffSession(db, centerId, slot, {
    confirmConflicts: options.confirmConflicts,
    actorUserId: options.actorUserId,
    locale: options.locale,
    now,
    hooks:
      "name" in teacher
        ? {
            // Runs first on the session's transaction; the slot is checked after it.
            before: async (tx) => {
              const added = await addTeacherMembership(
                tx,
                centerId,
                { ...teacher.name, email: null, phone: null, altPhone: null, locale: options.locale },
                { actorUserId: options.actorUserId, linkUserId: null, via: "session.quick", refusePrivileged: true },
              );
              // With no phone and no email nobody can match, so nothing can refuse it.
              if (!added.ok) throw new Error(`Quick session: the teacher was refused (${added.error}).`);
              slot.teacherId = added.userId;
            },
          }
        : undefined,
  });
}
