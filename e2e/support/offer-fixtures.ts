import type { PrismaClient } from "@prisma/client";

import { answerSessionRequest } from "../../lib/db/request-offers";
import { sessionRequestPayload } from "../../lib/teacher-requests";
import { deleteAuditRows } from "../../scripts/lib/audit-maintenance";
import { assertSafeToWrite } from "../../scripts/lib/env";

import { ACCOUNTS, SEED } from "./accounts";
import { dayFromToday, isoDayFromToday } from "./ui";

/**
 * AA14 (U4): a session teacher.downtown asked Downtown for (13:00–14:00, twelve
 * days ahead, on one of their own classes) which the branch answered with
 * another time (15:00–16:00) through the app's own writer, so it waits for the
 * teacher. Staging-guarded (S1). `remove` deletes the request, the session an
 * Accept made, and their notices and audit rows.
 */
export async function insertOfferedRequest(db: PrismaClient, tag: string) {
  assertSafeToWrite("the e2e request fixtures");
  const DAYS = 12;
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
  const [classGroup, room, manager] = await Promise.all([
    db.classGroup.findFirstOrThrow({
      where: { centerId, teacherId, active: true, endDate: { gte: dayFromToday(DAYS + 1) } },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
    db.room.findFirstOrThrow({ where: { centerId, active: true, capacity: { gt: 0 } }, orderBy: { name: "asc" }, select: { id: true } }),
    db.user.findUniqueOrThrow({ where: { email: ACCOUNTS.manager.email }, select: { id: true } }),
  ]);
  const request = await db.changeRequest.create({
    data: {
      centerId,
      type: "NEW_SESSION",
      requestedBy: teacherId,
      payload: sessionRequestPayload({
        classGroupId: classGroup.id,
        title: null,
        subjectId: null,
        gradeId: null,
        educationSystemId: null,
        proposedPrice: null,
        date: isoDayFromToday(DAYS),
        startTime: "13:00",
        endTime: "14:00",
        preferredRoomId: null,
        note: `e2e ${tag}`,
        contactPhone: null,
        revision: false,
      }) as never,
    },
    select: { id: true },
  });
  const sent = await answerSessionRequest(
    db,
    centerId,
    request.id,
    { roomId: room.id, extraRoomIds: [], date: dayFromToday(DAYS), startTime: "15:00", endTime: "16:00" },
    { actorUserId: manager.id, confirmConflicts: true, can: () => true },
  );
  if (!sent.ok) throw new Error(`e2e: the offer was refused (${sent.error})`);
  const created = () =>
    db.session.findMany({
      where: { centerId, teacherId, classGroupId: classGroup.id, date: dayFromToday(DAYS), startTime: "15:00", endTime: "16:00", isManual: true },
      select: { id: true },
    });
  return {
    centerId,
    requestId: request.id,
    note: `e2e ${tag}`,
    status: async () => (await db.changeRequest.findUniqueOrThrow({ where: { id: request.id }, select: { status: true } })).status,
    created,
    remove: async () => {
      const sessions = (await created()).map((row) => row.id);
      await deleteAuditRows(db, { centerId, entityId: { in: [request.id, ...sessions] } });
      await db.notification.deleteMany({ where: { payload: { path: ["requestId"], equals: request.id } } });
      await db.changeRequest.deleteMany({ where: { id: request.id } });
      await db.session.deleteMany({ where: { id: { in: sessions } } });
    },
  };
}
