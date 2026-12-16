import type { PrismaClient } from "@prisma/client";

import { deleteAuditRows } from "../../scripts/lib/audit-maintenance";
import { assertSafeToWrite } from "../../scripts/lib/env";

import { ACCOUNTS, SEED } from "./accounts";
import { dayFromToday } from "./ui";

/**
 * A one-time session (no class) the e2e suite inserts straight into the database
 * (V9): the seed gives teacher.downtown none, and the page that must render it is
 * the point of the test. Staging-guarded (S1). The title starts with the test's own
 * tag (the shared e2e prefix), so `removeE2eOneOffSessions(db, tag)`
 * (`scripts/lib/e2e-sessions.ts`) removes exactly this row and a second run leaves
 * the same row counts.
 *
 * It has the one-time shape (`oneOffSessionShapeError`, lib/db/sessions.ts): a
 * title, its teacher, a price and both halves of its own cut. Price and cut are 0:
 * no payment is ever recorded against it.
 */
export async function insertOneOffSession(
  db: PrismaClient,
  tag: string,
  /** AA2 (T30): how many days ahead; a week unless the test needs an edge of the 30-day tab. */
  daysAhead = 7,
): Promise<{ id: string; title: string }> {
  assertSafeToWrite("the e2e session fixtures");
  const membership = await db.membership.findFirst({
    where: {
      role: "TEACHER",
      active: true,
      user: { email: ACCOUNTS.teacherDowntown.email },
      center: { kind: "BRANCH", name: SEED.downtown },
    },
    select: { centerId: true, userId: true },
  });
  if (!membership) throw new Error("e2e: teacher.downtown has no active TEACHER membership at Downtown");
  const room = await db.room.findFirst({ where: { centerId: membership.centerId }, orderBy: { name: "asc" }, select: { id: true } });
  // Days ahead of the branch's own (Cairo) day, at midnight UTC (a session's
  // calendar day): never closed, never outside the visibility window.
  const date = dayFromToday(daysAhead);
  const title = daysAhead === 7 ? `${tag}-one-off` : `${tag}-one-off-${daysAhead}`;
  const session = await db.session.create({
    data: {
      centerId: membership.centerId,
      classGroupId: null,
      title,
      isManual: true,
      teacherId: membership.userId,
      roomId: room?.id ?? null,
      date,
      startTime: "07:00",
      endTime: "08:00",
      priceSnapshot: 0,
      centerShareType: "PERCENTAGE",
      centerShareValue: 0,
    },
    select: { id: true },
  });
  return { id: session.id, title };
}

/**
 * A small class at Downtown for "Copy to next term" (AA5): teacher.downtown's,
 * Fridays at 05:00 (a time no seeded class uses), no subject and no grade, with
 * one student enrolled. Returns what the test needs and `remove`, which deletes
 * it, every class copied from it, and their audit rows.
 */
export async function insertCopyableClass(db: PrismaClient) {
  assertSafeToWrite("the e2e class fixtures");
  const membership = await db.membership.findFirstOrThrow({
    where: {
      role: "TEACHER",
      active: true,
      user: { email: ACCOUNTS.teacherDowntown.email },
      center: { kind: "BRANCH", name: SEED.downtown },
    },
    select: { centerId: true, userId: true },
  });
  const { centerId, userId: teacherId } = membership;
  const [room, system, student] = await Promise.all([
    db.room.findFirstOrThrow({ where: { centerId, active: true, capacity: { gt: 0 } }, orderBy: { name: "asc" } }),
    db.centerCatalogSelection.findFirstOrThrow({
      where: { centerId, kind: "EDUCATION_SYSTEM", active: true },
      orderBy: { createdAt: "asc" },
      select: { educationSystemId: true },
    }),
    db.studentProfile.findFirstOrThrow({ where: { centerId, active: true }, orderBy: { studentCode: "asc" }, select: { id: true } }),
  ]);
  const target = await db.centerTerm.findFirstOrThrow({
    where: { centerId, active: true, endDate: { gte: dayFromToday(14) } },
    orderBy: { startDate: "desc" },
  });
  const source = await db.classGroup.create({
    data: {
      centerId,
      teacherId,
      roomId: room.id,
      educationSystemId: system.educationSystemId,
      price: 5_000,
      centerShareType: "FIXED",
      centerShareValue: 1_000,
      startDate: dayFromToday(-30),
      endDate: dayFromToday(1),
      schedules: { create: { centerId, dayOfWeek: 5, startTime: "05:00", endTime: "05:30" } },
      enrollments: { create: { centerId, studentProfileId: student.id, status: "ACTIVE" } },
    },
    select: { id: true },
  });
  const copies = () =>
    db.classGroup.findMany({
      where: { centerId, teacherId, id: { not: source.id }, schedules: { some: { dayOfWeek: 5, startTime: "05:00", endTime: "05:30" } } },
      include: { enrollments: true, _count: { select: { sessions: true } } },
    });
  return {
    centerId,
    classId: source.id,
    studentId: student.id,
    target,
    copies,
    remove: async () => {
      const ids = [source.id, ...(await copies()).map((row) => row.id)];
      const enrolments = await db.enrollment.findMany({ where: { classGroupId: { in: ids } }, select: { id: true } });
      await deleteAuditRows(db, { centerId, entityId: { in: [...ids, ...enrolments.map((row) => row.id)] } });
      await db.classGroup.deleteMany({ where: { id: { in: ids } } });
    },
  };
}
