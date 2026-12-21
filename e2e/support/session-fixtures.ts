import type { PrismaClient } from "@prisma/client";

import { createWorkbook } from "../../lib/db/workbooks";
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

/**
 * A closed one-time session at Downtown for the receipt and the slip (AA7):
 * teacher.downtown's, yesterday, ten seeded students present and paid (EGP 100
 * each: the branch 30, the teacher 70), the teacher paid by `payerEmail`.
 * `remove` deletes every row it made, money first.
 */
export async function insertPaidSession(db: PrismaClient, tag: string, payerEmail: string) {
  assertSafeToWrite("the e2e receipt fixtures");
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
  const [payer, method, students] = await Promise.all([
    db.user.findFirstOrThrow({ where: { email: payerEmail }, select: { id: true } }),
    db.centerPaymentMethod.findFirstOrThrow({ where: { centerId, active: true }, orderBy: { createdAt: "asc" } }),
    db.studentProfile.findMany({ where: { centerId, active: true }, orderBy: { studentCode: "asc" }, take: 10, select: { id: true } }),
  ]);
  if (students.length < 10) throw new Error("e2e: Downtown has fewer than ten active students");

  const title = `${tag}-paid`;
  const [price, branchPart, teacherPart] = [10_000, 3_000, 7_000];
  const closedAt = new Date();
  const session = await db.session.create({
    data: {
      centerId,
      classGroupId: null,
      title,
      isManual: true,
      teacherId,
      date: dayFromToday(-1),
      startTime: "05:00",
      endTime: "06:00",
      status: "COMPLETED",
      closedAt,
      closedBy: payer.id,
      closeMode: "MANUAL",
      priceSnapshot: price,
      centerShareType: "FIXED",
      centerShareValue: branchPart,
    },
    select: { id: true },
  });
  const remove = async () => {
    await db.settlementClaim.deleteMany({ where: { centerId, payment: { sessionId: session.id } } });
    await db.settlement.deleteMany({ where: { centerId, sessionId: session.id } });
    await db.payment.deleteMany({ where: { centerId, sessionId: session.id } });
    await db.sessionAttendee.deleteMany({ where: { centerId, sessionId: session.id } });
    await db.session.deleteMany({ where: { centerId, id: session.id } });
  };
  try {
    const settlement = await db.settlement.create({
      data: {
        centerId,
        teacherId,
        sessionId: session.id,
        totalAmount: teacherPart * students.length,
        status: "PAID",
        createdBy: payer.id,
        approvedBy: payer.id,
        approvedAt: closedAt,
        paidBy: payer.id,
        paidAt: closedAt,
      },
      select: { id: true },
    });
    for (const student of students) {
      const attendee = await db.sessionAttendee.create({
        data: { centerId, sessionId: session.id, studentProfileId: student.id, isDropIn: true, attendanceStatus: "PRESENT", recordedBy: payer.id },
        select: { id: true },
      });
      const payment = await db.payment.create({
        data: {
          centerId,
          sessionId: session.id,
          teacherId,
          sessionAttendeeId: attendee.id,
          studentProfileId: student.id,
          paymentMethodId: method.id,
          methodLabelSnapshot: method.name,
          amount: price,
          priceSnapshot: price,
          centerShareSnapshot: branchPart,
          teacherShareSnapshot: teacherPart,
          recordedBy: payer.id,
        },
        select: { id: true },
      });
      await db.settlementClaim.create({
        data: { centerId, settlementId: settlement.id, paymentId: payment.id, teacherShare: teacherPart },
      });
    }
  } catch (error) {
    await remove();
    throw error;
  }
  return {
    sessionId: session.id,
    title,
    collected: price * students.length,
    branchShare: branchPart * students.length,
    teacherShare: teacherPart * students.length,
    remove,
  };
}

/**
 * AA8 (T26, D-AA8-3) — "Sell at": a class of teacher.downtown's at Downtown
 * with two coming sessions (in two and three days, 05:00, a time no seeded
 * class uses) and a workbook of that class with 5 copies, made through the
 * real writer (`createWorkbook`). The test picks one session under Chosen
 * sessions and reads both session pages. `remove` deletes every row it made
 * and their audit rows.
 */
export async function insertSellAtFixture(db: PrismaClient, tag: string) {
  assertSafeToWrite("the e2e Sell at fixtures");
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
  const [room, system, manager] = await Promise.all([
    db.room.findFirstOrThrow({ where: { centerId, active: true, capacity: { gt: 0 } }, orderBy: { name: "asc" } }),
    db.centerCatalogSelection.findFirstOrThrow({
      where: { centerId, kind: "EDUCATION_SYSTEM", active: true },
      orderBy: { createdAt: "asc" },
      select: { educationSystemId: true },
    }),
    db.membership.findFirstOrThrow({ where: { centerId, role: "MANAGER", active: true }, select: { userId: true } }),
  ]);
  const klass = await db.classGroup.create({
    data: {
      centerId,
      teacherId,
      roomId: room.id,
      educationSystemId: system.educationSystemId,
      price: 5_000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 20,
      startDate: dayFromToday(-1),
      endDate: dayFromToday(10),
    },
    select: { id: true },
  });
  const sessionAt = (offset: number) =>
    db.session.create({
      data: {
        centerId,
        classGroupId: klass.id,
        teacherId,
        roomId: room.id,
        date: dayFromToday(offset),
        startTime: "05:00",
        endTime: "06:00",
        priceSnapshot: 5_000,
        centerShareType: "PERCENTAGE",
        centerShareValue: 20,
      },
      select: { id: true, date: true, startTime: true, endTime: true },
    });
  const chosen = await sessionAt(2);
  const other = await sessionAt(3);
  const title = `${tag} Sell at`;
  const created = await db.$transaction((tx) =>
    createWorkbook(tx, {
      centerId, teacherId, classGroupId: klass.id, title, price: 4_000, centerShareType: "PERCENTAGE", centerShareValue: 20,
      initialCopies: 5, actorUserId: manager.userId,
    }),
  );
  if (!created.ok) throw new Error(`e2e Sell at: ${created.error}`);
  const workbookId = created.workbookId;
  return {
    title,
    workbookId,
    chosen,
    other,
    remove: async () => {
      const links = await db.sessionWorkbook.findMany({ where: { centerId, workbookId }, select: { id: true } });
      const moves = await db.workbookStockMovement.findMany({ where: { centerId, workbookId }, select: { id: true } });
      await deleteAuditRows(db, { centerId, entityId: { in: [workbookId, klass.id, ...links.map((row) => row.id), ...moves.map((row) => row.id)] } });
      await db.workbook.deleteMany({ where: { centerId, id: workbookId } });
      await db.session.deleteMany({ where: { centerId, classGroupId: klass.id } });
      await db.classGroup.deleteMany({ where: { centerId, id: klass.id } });
    },
  };
}
