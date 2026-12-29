import type { Prisma, PrismaClient } from "@prisma/client";

import { expectedAt } from "../expected-at.ts";
import { displayName, localPersonName, otherLanguageName } from "../person-name.ts";
import type { SessionBuyer } from "../session-buyers.ts";
import { sessionTimeZone } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

type Db = PrismaClient | Prisma.TransactionClient;

const NAMES = { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const;

/**
 * **The students of one session, as buyers (BUG3, D-BUG3-13)** — the Sell
 * dialog's list when a session is chosen: everyone on its roster, everyone
 * expected at it (`expectedAt`, the one rule) and everyone whose booking is
 * confirmed. Those who attended (Present or Late) first, then the others,
 * each by the name shown in `locale`.
 *
 * Read only, every query pinned to `centerId` (rule 1): a session of another
 * branch, or one before an assistant's `from`, answers null. Names and codes
 * only, never a phone. It decides nothing: `sellWorkbook` still checks the
 * buyer under the workbook's lock. `ownNamesOnly`: a workspace shows its own
 * record's name alone, never the account's.
 */
export async function sessionBuyers(
  db: Db,
  centerId: string,
  sessionId: string,
  options: { locale: string; from?: Date | null; ownNamesOnly?: boolean },
): Promise<SessionBuyer[] | null> {
  const session = await db.session.findFirst({
    where: scopedWhere(centerId, { id: sessionId, ...(options.from ? { date: { gte: options.from } } : {}) }),
    select: { id: true, classGroupId: true, date: true, startTime: true, timezone: true },
  });
  if (!session) return null;

  const student = {
    select: { id: true, studentCode: true, ...NAMES, user: { select: NAMES } },
  } as const;
  const [roster, enrolments, bookings] = await Promise.all([
    db.sessionAttendee.findMany({
      where: scopedWhere(centerId, { sessionId: session.id, studentProfileId: { not: null } }),
      select: { attendanceStatus: true, studentProfile: student },
    }),
    session.classGroupId
      ? db.enrollment.findMany({
          where: scopedWhere(centerId, {
            classGroupId: session.classGroupId,
            status: "ACTIVE" as const,
            studentProfile: { active: true },
          }),
          select: { status: true, activeSince: true, studentProfile: student },
        })
      : Promise.resolve([]),
    db.sessionBooking.findMany({
      where: scopedWhere(centerId, { sessionId: session.id, status: "CONFIRMED" as const }),
      select: { studentId: true },
    }),
  ]);
  const booked =
    bookings.length > 0
      ? await db.studentProfile.findMany({
          where: scopedWhere(centerId, { userId: { in: bookings.map((row) => row.studentId) }, active: true }),
          ...student,
        })
      : [];

  const zone = sessionTimeZone(session, null);
  type Student = (typeof booked)[number];
  const attended = new Set(
    roster.flatMap((row) => (row.studentProfile && row.attendanceStatus !== "ABSENT" ? [row.studentProfile.id] : [])),
  );
  const students = new Map<string, Student>();
  for (const row of roster) if (row.studentProfile) students.set(row.studentProfile.id, row.studentProfile);
  for (const row of enrolments) if (expectedAt(row, session, zone)) students.set(row.studentProfile.id, row.studentProfile);
  for (const row of booked) students.set(row.id, row);

  const { locale } = options;
  const collator = new Intl.Collator(locale === "ar" ? "ar" : "en", { numeric: true });
  return [...students.values()]
    .map((row): SessionBuyer => {
      const names = localPersonName(row, options.ownNamesOnly ? null : row.user);
      return {
        id: row.id,
        primary: displayName(names, locale),
        altLabel: otherLanguageName(names, locale) || null,
        secondary: row.studentCode,
        attended: attended.has(row.id),
      };
    })
    .sort(
      (a, b) =>
        Number(b.attended) - Number(a.attended) ||
        collator.compare(a.primary, b.primary) ||
        collator.compare(a.secondary, b.secondary),
    );
}
