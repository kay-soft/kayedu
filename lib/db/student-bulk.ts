import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:people` runs this module outside the
// Next.js runtime.
import { localDisplayName } from "../person-name.ts";
import type { StudentBulkAct, StudentBulkPlan } from "../validation/student-bulk.ts";
import { auditRowData, writeAuditRows } from "./audit-row.ts";
import { lockUsers } from "./record-move.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * ADD7 (decision 8) — **many students of one branch at once**, from the Students
 * page with a Teacher, a Class or Private students in its filter:
 *
 * - **Remove from class**: their ACTIVE place in the filter's class, or in every class
 *   of its teacher, ends the way staff **Remove** ends one (REMOVED; what is already
 *   recorded is untouched).
 * - **Deactivate**: `active` off, as the row's own button.
 * - **Delete**: only whoever has no history here at all; whoever attended, booked,
 *   paid, bought a workbook or did an exam or homework is deactivated instead
 *   (rule 2 — attendance and money are append-only). **The Delete on one student's own
 *   page is the same function** (`deleteWithoutHistory`, FIX3): it refuses instead.
 *
 * One transaction, the students' rows locked first, so what is counted as history is
 * what is there when they are deleted. Pressed twice, the second press finds nothing
 * to do and writes nothing. One audit row for each student that changed, ids only.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const BULK_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 } as const;

export type StudentBulkRequest = {
  centerId: string;
  act: StudentBulkAct;
  studentProfileIds: readonly string[];
  /** The page's own filters, by id. */
  teacherUserId: string | null;
  classGroupId: string | null;
};

/** The classes "Remove from class" means: the one in the filter, else all of its teacher's. Never another branch's. */
async function classesMeant(db: Db, request: StudentBulkRequest): Promise<string[]> {
  if (!request.classGroupId && !request.teacherUserId) return [];
  const rows = await db.classGroup.findMany({
    where: scopedWhere(request.centerId, {
      ...(request.classGroupId ? { id: request.classGroupId } : {}),
      ...(request.teacherUserId ? { teacherId: request.teacherUserId } : {}),
    }),
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/**
 * Anything a delete would take away, or would be refused for: on a session's list
 * (present, late or absent), a payment, a workbook, an exam or homework, a notebook
 * tick, an answer at the door, or a place booked in a session of this branch.
 */
function withHistory(centerId: string): Prisma.StudentProfileWhereInput {
  return {
    OR: [
      { attendees: { some: {} } },
      { attendanceChanges: { some: {} } },
      { payments: { some: {} } },
      { workbookSales: { some: {} } },
      { assessmentAttempts: { some: {} } },
      { notebookMarks: { some: {} } },
      { entryDecisions: { some: {} } },
      { user: { sessionBookings: { some: { centerId } } } },
    ],
  };
}

/** What the confirmation says. The act itself counts again, on the locked rows. */
export async function planStudentBulk(db: Db, request: StudentBulkRequest, locale: string): Promise<StudentBulkPlan> {
  const { centerId, act } = request;
  const ids = [...request.studentProfileIds];
  const here = scopedWhere(centerId, { id: { in: ids } });
  const plan: StudentBulkPlan = { removed: 0, deactivated: 0, deleted: 0, unchanged: 0, elsewhere: [] };
  let touched: string[];

  if (act === "remove") {
    const classIds = await classesMeant(db, request);
    const rows = await db.enrollment.findMany({
      where: scopedWhere(centerId, { studentProfileId: { in: ids }, classGroupId: { in: classIds }, status: "ACTIVE" as const }),
      distinct: ["studentProfileId"],
      select: { studentProfileId: true },
    });
    touched = rows.map((row) => row.studentProfileId);
    plan.removed = touched.length;
  } else {
    const rows = await db.studentProfile.findMany({ where: here, select: { id: true, active: true } });
    const kept = act === "delete" ? new Set((await db.studentProfile.findMany({ where: { AND: [here, withHistory(centerId)] }, select: { id: true } })).map((row) => row.id)) : null;
    const deleted = rows.filter((row) => kept !== null && !kept.has(row.id));
    const deactivated = rows.filter((row) => row.active && (kept === null || kept.has(row.id)));
    touched = [...deleted, ...deactivated].map((row) => row.id);
    plan.deleted = deleted.length;
    plan.deactivated = deactivated.length;
  }
  plan.unchanged = new Set(ids).size - touched.length;
  plan.elsewhere = await alsoWithAnotherTeacher(db, request, touched, locale);
  return plan;
}

/**
 * The names of those who are also in a class of another teacher than the filter's
 * (its class's teacher). With only Private students in the filter there is no such
 * teacher: then whoever is with two teachers or more.
 */
async function alsoWithAnotherTeacher(db: Db, request: StudentBulkRequest, studentProfileIds: readonly string[], locale: string): Promise<string[]> {
  if (studentProfileIds.length === 0) return [];
  const { centerId } = request;
  const teacherUserId =
    request.teacherUserId ??
    (request.classGroupId ? ((await db.classGroup.findFirst({ where: scopedWhere(centerId, { id: request.classGroupId }), select: { teacherId: true } }))?.teacherId ?? null) : null);

  const rows = await db.studentProfile.findMany({
    where: scopedWhere(centerId, {
      id: { in: [...studentProfileIds] },
      enrollments: { some: { centerId, status: "ACTIVE" as const, classGroup: { centerId, active: true, ...(teacherUserId ? { teacherId: { not: teacherUserId } } : {}) } } },
    }),
    orderBy: { studentCode: "asc" },
    select: {
      firstName: true,
      lastName: true,
      firstNameAr: true,
      lastNameAr: true,
      user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
      enrollments: { where: { centerId, status: "ACTIVE", classGroup: { active: true } }, select: { classGroup: { select: { teacherId: true } } } },
    },
  });
  return rows
    .filter((row) => teacherUserId !== null || new Set(row.enrollments.map((place) => place.classGroup.teacherId)).size > 1)
    .map((row) => localDisplayName(row, row.user, locale));
}

export type StudentBulkDone = {
  removed: number;
  deactivated: number;
  /** The records that are gone — the caller clears their ID cards from the file store. */
  deletedIds: string[];
  /** The classes that lost somebody — their pages are drawn again. */
  classGroupIds: string[];
};

export function runStudentBulk(client: PrismaClient, request: StudentBulkRequest & { actorUserId: string }): Promise<StudentBulkDone> {
  return client.$transaction(async (tx) => {
    const { centerId, act, actorUserId } = request;
    const ids = [...new Set(request.studentProfileIds)];
    const done: StudentBulkDone = { removed: 0, deactivated: 0, deletedIds: [], classGroupIds: [] };

    let toDeactivate: string[];
    if (act === "delete") {
      const { kept, deletedIds } = await deleteWithoutHistory(tx, { centerId, actorUserId, ids });
      toDeactivate = kept;
      done.deletedIds = deletedIds;
    } else {
      toDeactivate = await lockRecords(tx, centerId, ids);
    }
    if (act === "remove") return toDeactivate.length === 0 ? done : { ...done, ...(await leaveClasses(tx, request, toDeactivate)) };

    const off = await tx.studentProfile.updateManyAndReturn({
      where: scopedWhere(centerId, { id: { in: toDeactivate }, active: true }),
      data: { active: false },
      select: { id: true },
    });
    await writeAuditRows(
      tx,
      off.map((row) => auditRowData({ centerId, actorUserId, action: "student.deactivate", entityType: "StudentProfile", entityId: row.id })),
    );
    return { ...done, deactivated: off.length };
  }, BULK_TRANSACTION_OPTIONS);
}

/** Locks these records of the branch; answers which of them are there. */
async function lockRecords(tx: Tx, centerId: string, ids: readonly string[]): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "StudentProfile" WHERE "centerId" = ${centerId} AND "id" = ANY(${[...ids]}) ORDER BY "id" FOR UPDATE`;
  return rows.map((row) => row.id);
}

/**
 * **The one delete of a student** (FIX3), for many at once and for one: whoever has
 * history here (`withHistory`) is kept, everybody else is deleted. People are locked
 * before records, as every move of a record locks them (`moveRecord`), and history is
 * counted on the locked rows, whatever its age.
 */
async function deleteWithoutHistory(tx: Tx, { centerId, actorUserId, ids }: { centerId: string; actorUserId: string; ids: readonly string[] }): Promise<{ kept: string[]; deletedIds: string[] }> {
  const people = await tx.studentProfile.findMany({ where: scopedWhere(centerId, { id: { in: [...ids] } }), select: { userId: true } });
  await lockUsers(tx, people.map((row) => row.userId));
  const here = await lockRecords(tx, centerId, ids);
  const kept = new Set((await tx.studentProfile.findMany({ where: { AND: [scopedWhere(centerId, { id: { in: here } }), withHistory(centerId)] }, select: { id: true } })).map((row) => row.id));
  return {
    kept: here.filter((id) => kept.has(id)),
    deletedIds: await deleteRecords(tx, { centerId, actorUserId, ids: here.filter((id) => !kept.has(id)) }),
  };
}

/** Delete on one student's own page. With history nothing changes: `inUse`, and staff may deactivate them. */
export function deleteStudent(client: PrismaClient, input: { centerId: string; actorUserId: string; studentProfileId: string }): Promise<"deleted" | "inUse" | "notFound"> {
  return client.$transaction(async (tx) => {
    const { kept, deletedIds } = await deleteWithoutHistory(tx, { centerId: input.centerId, actorUserId: input.actorUserId, ids: [input.studentProfileId] });
    return deletedIds.length > 0 ? "deleted" : kept.length > 0 ? "inUse" : "notFound";
  }, BULK_TRANSACTION_OPTIONS);
}

/** One audit row for each student, with every class they left. */
async function leaveClasses(tx: Tx, request: StudentBulkRequest & { actorUserId: string }, ids: string[]): Promise<Pick<StudentBulkDone, "removed" | "classGroupIds">> {
  const { centerId, actorUserId } = request;
  const classIds = await classesMeant(tx, request);
  const ended = await tx.enrollment.updateManyAndReturn({
    where: scopedWhere(centerId, { studentProfileId: { in: ids }, classGroupId: { in: classIds }, status: "ACTIVE" as const }),
    data: { status: "REMOVED" },
    select: { studentProfileId: true, classGroupId: true },
  });
  const left = new Map<string, string[]>();
  for (const row of ended) left.set(row.studentProfileId, [...(left.get(row.studentProfileId) ?? []), row.classGroupId]);
  await writeAuditRows(
    tx,
    [...left].map(([studentProfileId, classGroupIds]) =>
      auditRowData({ centerId, actorUserId, action: "student.classes.leave", entityType: "StudentProfile", entityId: studentProfileId, after: { classGroupIds: classGroupIds.sort() } }),
    ),
  );
  return { removed: left.size, classGroupIds: [...new Set(ended.map((row) => row.classGroupId))] };
}

/**
 * The records, the branch's blocks on them, and the people nobody else knows (the
 * rule of `deletePersonIfOrphaned`, and stricter): never somebody with a login, an admin, or somebody another place has on file. Their row in `User` also
 * stays when something that cannot be deleted still names them.
 */
async function deleteRecords(tx: Tx, { centerId, actorUserId, ids }: { centerId: string; actorUserId: string; ids: string[] }): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx.studentProfile.findMany({ where: scopedWhere(centerId, { id: { in: ids } }), select: { id: true, userId: true, studentCode: true } });
  const userIds = rows.map((row) => row.userId);

  const blocks = await tx.studentBlock.groupBy({ by: ["blockedUserId"], where: scopedWhere(centerId, { blockedUserId: { in: userIds } }), _count: { _all: true } });
  const blocksOf = new Map(blocks.map((row) => [row.blockedUserId, row._count._all]));
  await tx.studentBlock.deleteMany({ where: scopedWhere(centerId, { blockedUserId: { in: userIds } }) });
  await tx.studentProfile.deleteMany({ where: scopedWhere(centerId, { id: { in: rows.map((row) => row.id) } }) });

  const orphans = (
    await tx.user.findMany({
      where: {
        id: { in: userIds },
        authId: null,
        isPlatformAdmin: false,
        memberships: { none: {} },
        studentProfiles: { none: {} },
        reservations: { none: {} },
        sessionBookings: { none: {} },
        taughtClasses: { none: {} },
        taughtSessions: { none: {} },
        settlements: { none: {} },
        platformPayments: { none: {} },
      },
      select: { id: true },
    })
  ).map((row) => row.id);
  await tx.user.deleteMany({ where: { id: { in: orphans } } });

  const gone = new Set(orphans);
  await writeAuditRows(
    tx,
    rows.map((row) =>
      auditRowData({
        centerId,
        actorUserId,
        action: "student.delete",
        entityType: "StudentProfile",
        entityId: row.id,
        before: { userId: row.userId, studentCode: row.studentCode },
        after: { personDeleted: gone.has(row.userId), blocksRemoved: blocksOf.get(row.userId) ?? 0 },
      }),
    ),
  );
  return rows.map((row) => row.id);
}
