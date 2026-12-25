import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — the gates and the seed file requests outside
// the Next.js runtime.
import type { RequestCut } from "../teacher-requests.ts";
import { requestHoursRefusal, type HoursRefusal } from "./branch-hours.ts";
import { defaultCut } from "./request-terms.ts";
import { resolveRoomSet } from "./room-sets.ts";

/**
 * AA14 — what every path that files a teacher's request does the same way: the
 * teacher's own forms, "teach here" and their assistant's.
 */

type Db = PrismaClient | Prisma.TransactionClient;

type Place = { preferredRoomId?: string | null; preferredExtraRoomIds?: string[] };
type When = Parameters<typeof requestHoursRefusal>[2];

export type RequestPlaceRefusal = { error: "roomNotFound" } | HoursRefusal;

/**
 * Where and when a new class, a new session or a move is asked for: the wished
 * room is the branch's own and active, with any room joined to it linked to it
 * (a busy one may still be wished for); and every date falls inside the
 * branch's opening hours (U2 — a teacher is refused, staff are only warned).
 */
export async function requestPlaceRefusal(db: Db, centerId: string, details: Place & When, now: Date = new Date()): Promise<RequestPlaceRefusal | null> {
  if (details.preferredRoomId || details.preferredExtraRoomIds?.length) {
    const rooms = await resolveRoomSet(db, centerId, details.preferredRoomId ?? null, details.preferredExtraRoomIds ?? []);
    if (!rooms.ok) return { error: "roomNotFound" };
  }
  return requestHoursRefusal(db, centerId, details, now);
}

/**
 * The request with the branch's cut the teacher was shown beside their price
 * (AA4), frozen: a branch that approves with another cut has changed what they
 * asked for (U4). An extra session on a class is at the class's own cut.
 */
export async function withShownCut<Details extends { educationSystemId: string | null; classGroupId?: string | null }>(
  db: Db,
  centerId: string,
  details: Details,
): Promise<Details & { shownCut: RequestCut | null }> {
  return { ...details, shownCut: details.classGroupId ? null : await defaultCut(db, centerId, details.educationSystemId) };
}
