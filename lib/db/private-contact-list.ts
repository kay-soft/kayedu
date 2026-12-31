import type { PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` runs this module
// outside the Next.js runtime.
import { branchName, type BilingualName } from "../branch-name.ts";
import { formatPhone } from "../phone.ts";
import { classDisplayName } from "../session-label.ts";
import type { XlsxCell, XlsxSheet } from "../xlsx-stream.ts";
import { writeAuditRow } from "./audit-row.ts";
import { classLabelSelect } from "./assessments.ts";
import { OWN_CONTACT_AUDIT } from "./private-contact-edit.ts";
import { listOwnContacts, ownStudentIdsAt, type OwnContactFilter, type OwnContactRow } from "./private-contacts.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * ADD7 (D-ADD7-20) — what **My private students** shows beside each contact: the
 * branch, and the teacher's own classes the student is in there. The same three facts
 * for every student: a page or a file that said anything more could say that the
 * branch has a number of its own (D-ADD7-17).
 */
export type OwnStudentRow = OwnContactRow & {
  /** Null: the student, or the branch, is gone. */
  branch: BilingualName | null;
  studentCode: string | null;
  classes: { id: string; name: string }[];
};

type Input = {
  teacherUserId: string;
  /** Where the teacher teaches now. Anywhere else the branch is named, and nothing of its classes. */
  teachesAt: readonly string[];
  locale: string;
};

export async function ownStudentsPage(
  db: PrismaClient,
  input: Input & { filter: OwnContactFilter; skip: number; take: number },
): Promise<{ total: number; rows: OwnStudentRow[] }> {
  const { teacherUserId, teachesAt, locale } = input;
  const { total, rows } = await listOwnContacts(db, teacherUserId, { ...input.filter, skip: input.skip, take: input.take });
  const byBranch = new Map<string, string[]>();
  for (const row of rows) {
    if (row.centerId && row.studentProfileId) byBranch.set(row.centerId, [...(byBranch.get(row.centerId) ?? []), row.studentProfileId]);
  }
  // One branch at a time, each read with its own id (CLAUDE.md rule 1).
  const branches = new Map(
    await Promise.all(
      [...byBranch].map(async ([centerId, branchStudents]) => {
        const ids = teachesAt.includes(centerId) ? branchStudents : [];
        const [branch, students, places] = await Promise.all([
          db.center.findUnique({ where: { id: centerId }, select: { name: true, nameEn: true } }),
          db.studentProfile.findMany({ where: scopedWhere(centerId, { id: { in: ids } }), select: { id: true, studentCode: true } }),
          db.enrollment.findMany({
            where: scopedWhere(centerId, { studentProfileId: { in: ids }, status: "ACTIVE" as const, classGroup: { teacherId: teacherUserId, active: true } }),
            select: { studentProfileId: true, classGroup: { select: classLabelSelect(centerId) } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          }),
        ]);
        return [centerId, { branch, codes: new Map(students.map((student) => [student.id, student.studentCode])), places }] as const;
      }),
    ),
  );
  return {
    total,
    rows: rows.map((row) => {
      const at = row.studentProfileId ? branches.get(row.centerId ?? "") : undefined;
      return {
        ...row,
        branch: at?.branch ?? null,
        studentCode: at?.codes.get(row.studentProfileId!) ?? null,
        classes: (at?.places ?? []).flatMap((place) =>
          place.studentProfileId === row.studentProfileId ? [{ id: place.classGroup.id, name: classDisplayName(locale, place.classGroup) }] : [],
        ),
      };
    }),
  };
}

/** The teacher's active classes that hold somebody of theirs: the Class filter. One branch at a time. */
export async function ownClassChoices(db: PrismaClient, input: Input): Promise<{ id: string; centerId: string; name: string }[]> {
  const { teacherUserId, teachesAt, locale } = input;
  const perBranch = await Promise.all(
    teachesAt.map(async (centerId) => {
      const ids = await ownStudentIdsAt(db, { centerId, teacherUserId });
      if (ids.length === 0) return [];
      const classes = await db.classGroup.findMany({
        where: scopedWhere(centerId, { teacherId: teacherUserId, active: true, enrollments: { some: { status: "ACTIVE" as const, studentProfileId: { in: ids } } } }),
        select: classLabelSelect(centerId),
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      });
      return classes.map((row) => ({ id: row.id, centerId, name: classDisplayName(locale, row) }));
    }),
  );
  return perBranch.flat();
}

// ── The Excel file ──────────────────────────────────────────────────────────

export const OWN_STUDENTS_COLUMNS = ["nameEn", "nameAr", "phone", "altPhone", "email", "parentEn", "parentAr", "parentPhone", "parentAltPhone", "branch", "classes"] as const;
const EXPORT_PAGE = 500;

const cell = (value: string | null | undefined): XlsxCell => (value ? { kind: "text", value } : null);
const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(" ");

/** Every contact of the teacher's, read a page at a time as the file is sent. */
export function ownStudentsSheet(db: PrismaClient, input: Input & { text: (key: string) => string }): XlsxSheet {
  const { locale, text } = input;
  async function* pages() {
    for (let skip = 0; ; skip += EXPORT_PAGE) {
      const { rows } = await ownStudentsPage(db, { ...input, filter: {}, skip, take: EXPORT_PAGE });
      yield rows.map((row): XlsxCell[] => [
        cell(joined(row.firstName, row.lastName)),
        cell(joined(row.firstNameAr, row.lastNameAr)),
        cell(formatPhone(row.phone)),
        cell(formatPhone(row.altPhone)),
        cell(row.email),
        cell(joined(row.parentFirstName, row.parentLastName)),
        cell(joined(row.parentFirstNameAr, row.parentLastNameAr)),
        cell(formatPhone(row.parentPhone)),
        cell(formatPhone(row.parentAltPhone)),
        cell(row.branch ? branchName(row.branch, locale) : null),
        cell(row.classes.map((entry) => entry.name).join(locale === "ar" ? "، " : ", ")),
      ]);
      if (rows.length < EXPORT_PAGE) return;
    }
  }
  return { name: text("sheet"), headers: OWN_STUDENTS_COLUMNS.map((key) => text(`columns.${key}`)), pages: pages() };
}

/** Written before the first byte leaves. On the teacher's own trail, and on no branch's: a count and nothing else. */
export async function recordOwnExport(db: PrismaClient, teacherUserId: string): Promise<void> {
  const { total } = await listOwnContacts(db, teacherUserId, { take: 1 });
  await writeAuditRow(db, { centerId: null, actorUserId: teacherUserId, action: OWN_CONTACT_AUDIT.export, entityType: "User", entityId: teacherUserId, after: { count: total } });
}
