import type { PrismaClient } from "@prisma/client";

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
