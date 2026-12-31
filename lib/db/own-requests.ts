import type { ChangeRequestStatus, ChangeRequestType, Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:approvals` calls this module
// directly, outside the Next.js runtime.
import type { SessionLabelSource } from "../session-label.ts";
import { isScheduleRequestType, readClassRequest, readSessionRequest, scheduleRequestTarget } from "../teacher-requests.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { expireOwnOffers } from "./request-offers.ts";
import { withoutAssistantId } from "./request-view.ts";
import { scheduleRequestTargets } from "./schedule-requests.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * AA2 (T54) — a teacher's **own pending requests at every branch**: new class,
 * new session, reschedule, cancel and end class, newest first, at the branches
 * they teach at and the ones they only asked (a teach-here request). The
 * teacher's Approvals page lists them, each with the Y10 Withdraw. AA14 (U4):
 * the ones the branch changed — waiting for the teacher — come first; one past
 * its time is moved to EXPIRED on the way and is not listed.
 *
 * Which branches: the ones holding a waiting request **by this account** — its
 * own rows, the shape `listRequestBranches` already reads. Everything about a
 * request is then read one branch at a time (`centerId` on every read) and
 * joined in memory (rule 1). The assistant who filed one is never returned,
 * only that an assistant did (D-W37).
 */

const AWAITING_TEACHER: ChangeRequestStatus = "AWAITING_TEACHER";
const WAITING: ChangeRequestStatus[] = ["PENDING", AWAITING_TEACHER];
/** More than any teacher keeps waiting at one branch; a flood never grows the page. */
const PER_BRANCH = 100;
/** BUG5 (note 30) — what the Sessions page's Requested tab lists; class requests stay on Classes. */
export const SESSION_REQUEST_TYPES: ChangeRequestType[] = ["NEW_SESSION", "RESCHEDULE_SESSION", "CANCEL_SESSION"];

export async function ownPendingRequests(db: PrismaClient, teacherUserId: string) {
  await expireOwnOffers(db, teacherUserId);
  return ownRequests(db, { requestedBy: teacherUserId, status: { in: WAITING } });
}

/**
 * BUG5 (note 30, D-BUG5-11) — every session this teacher asked for, whatever
 * became of it: a new one, a move, a cancellation; at the branches they teach at
 * and the ones they only asked. The ones the branch changed come first, then the
 * newest. `branchId` is the page's Place filter. The caller has moved the offers
 * past their time (`expireOwnOffers`).
 */
export async function ownSessionRequests(db: PrismaClient, teacherUserId: string, branchId?: string) {
  return ownRequests(db, { requestedBy: teacherUserId, type: { in: SESSION_REQUEST_TYPES } }, branchId);
}

/** How many of them wait for an answer — the tab's count. */
export async function countWaitingSessionRequests(db: PrismaClient, teacherUserId: string, branchId?: string): Promise<number> {
  const where = { requestedBy: teacherUserId, type: { in: SESSION_REQUEST_TYPES }, status: { in: WAITING } };
  const branches = await branchesWith(db, where, branchId);
  const counts = await Promise.all(branches.map((branch) => db.changeRequest.count({ where: scopedWhere(branch.id, where) })));
  return counts.reduce((sum, count) => sum + count, 0);
}

/**
 * BUG5 (note 31) — where a notice about one of this teacher's own requests goes:
 * what kind it is and at which branch. Null for anyone else's.
 */
export async function ownRequestPlace(db: PrismaClient, teacherUserId: string, requestId: string) {
  const request = await db.changeRequest.findFirst({
    where: { id: requestId, requestedBy: teacherUserId, center: ACCESSIBLE_CENTER },
    select: { type: true, centerId: true },
  });
  if (!request) return null;
  // ADD6: "bring my own students" is answered on the Branches page.
  const kind = request.type === "BRING_STUDENTS" ? ("branch" as const) : SESSION_REQUEST_TYPES.includes(request.type) ? ("session" as const) : ("class" as const);
  return { centerId: request.centerId, kind };
}

/** This account's own rows only: `requestedBy` is on every filter. */
type OwnRequestWhere = Prisma.ChangeRequestWhereInput & { requestedBy: string };

function branchesWith(db: PrismaClient, where: OwnRequestWhere, branchId?: string) {
  return db.center.findMany({
    where: { ...ACCESSIBLE_CENTER, ...(branchId ? { id: branchId } : {}), changeRequests: { some: where } },
    select: { id: true, name: true, nameEn: true },
  });
}

async function ownRequests(db: PrismaClient, where: OwnRequestWhere, branchId?: string) {
  const branches = await branchesWith(db, where, branchId);
  const perBranch = await Promise.all(branches.map((branch) => requestsAt(db, branch, where)));
  const first = (row: { status: ChangeRequestStatus }) => (row.status === AWAITING_TEACHER ? 0 : 1);
  return perBranch
    .flat()
    .sort((a, b) => first(a) - first(b) || b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
}

export type OwnRequest = Awaited<ReturnType<typeof ownRequests>>[number];

async function requestsAt(db: PrismaClient, branch: { id: string; name: string; nameEn: string | null }, where: OwnRequestWhere) {
  const rows = (
    await db.changeRequest.findMany({
      where: scopedWhere(branch.id, where),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: PER_BRANCH,
    })
  ).map(withoutAssistantId);

  // What the requests name at this branch: sessions and classes, and the
  // catalog entries of a proposal — with this branch's own names.
  const ids = { sessionIds: [] as string[], classGroupIds: [] as string[] };
  const subjectIds = new Set<string>();
  const gradeIds = new Set<string>();
  const systemIds = new Set<string>();
  for (const row of rows) {
    if (isScheduleRequestType(row.type)) {
      const target = scheduleRequestTarget(row.type, row.payload);
      if (target.sessionId) ids.sessionIds.push(target.sessionId);
      if (target.classGroupId) ids.classGroupIds.push(target.classGroupId);
      continue;
    }
    // ADD6: it names no class, no session and nothing of the catalog.
    if (row.type === "BRING_STUDENTS") continue;
    const details = row.type === "NEW_CLASS" ? readClassRequest(row.payload) : readSessionRequest(row.payload);
    if ("classGroupId" in details && details.classGroupId) ids.classGroupIds.push(details.classGroupId);
    if (details.subjectId) subjectIds.add(details.subjectId);
    if (details.gradeId) gradeIds.add(details.gradeId);
    if (details.educationSystemId) systemIds.add(details.educationSystemId);
  }
  const catalog = {
    id: true,
    nameAr: true,
    nameEn: true,
    selections: { where: { centerId: branch.id }, select: { displayNameAr: true, displayNameEn: true }, take: 1 },
  } as const;
  const [targets, subjects, grades, systems] = await Promise.all([
    scheduleRequestTargets(db, branch.id, ids),
    subjectIds.size > 0 ? db.catalogSubject.findMany({ where: { id: { in: [...subjectIds] } }, select: catalog }) : [],
    gradeIds.size > 0 ? db.catalogGrade.findMany({ where: { id: { in: [...gradeIds] } }, select: catalog }) : [],
    systemIds.size > 0
      ? db.catalogEducationSystem.findMany({ where: { id: { in: [...systemIds] } }, select: catalog })
      : [],
  ]);
  const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
  const gradeById = new Map(grades.map((grade) => [grade.id, grade]));
  const systemById = new Map(systems.map((system) => [system.id, system]));
  const proposed = (details: { subjectId: string | null; gradeId: string | null; educationSystemId: string | null }) => ({
    subject: details.subjectId ? subjectById.get(details.subjectId) : null,
    grade: details.gradeId ? gradeById.get(details.gradeId) : null,
    educationSystem: details.educationSystemId ? systemById.get(details.educationSystemId) : null,
  });

  return rows.map((row) => {
    /** What `sessionDisplayName` names a proposal by; null for a schedule change (its target names it). */
    let proposal: SessionLabelSource | null = null;
    if (row.type === "NEW_CLASS") {
      proposal = proposed(readClassRequest(row.payload));
    } else if (row.type === "NEW_SESSION") {
      const details = readSessionRequest(row.payload);
      const classGroup = details.classGroupId ? targets.classes.get(details.classGroupId) : undefined;
      proposal = classGroup
        ? { title: details.title, classGroup }
        : { title: details.title, ...proposed(details) };
    }
    return { ...row, branch, targets, proposal };
  });
}
