import type { Prisma } from "@prisma/client";

/**
 * Y7 (D-Y07) — the Students and Teachers list filters, as `where` fragments.
 * Pure on purpose (no client, no `@/` imports): the list pages pass them to the
 * centre-scoped `scoped(ctx).students` / `.teachers` helpers, which add
 * `centerId`, and `check:people` builds the same fragments to prove they stay
 * inside one branch.
 *
 * - **Status** — Active (the default: no `?status=`), Inactive, All.
 * - **A student's grade** — the grade on file at this branch
 *   (`StudentProfile.gradeId`) only; never a past grade or the account grade.
 *   AA4: the education system on file (`.educationSystemId`) the same way.
 *   ADD7 (decision 8): **Teacher** and **Class** are a place they hold now (an
 *   ACTIVE enrolment) in a class of this branch, and **Private students** the
 *   records still private (`privateAt`).
 * - **A teacher's subject / grade / education system** — "taught at this branch, ever": any
 *   class whose teacher they are **at this `centerId`**, inactive and
 *   deactivated classes included; with **Current only**, a class that is
 *   active and has not ended by the branch's today. The class relation is
 *   filtered by `centerId` itself, so a class the same person teaches at
 *   another centre never matches (the M12 leak rule) — the membership's own
 *   centre scope alone would not stop that, because `User.taughtClasses`
 *   spans every centre.
 */

export type ListStatus = "active" | "inactive" | "all";

/** `?status=` → the filter; anything unknown (or nothing) is Active, the default. */
export function parseListStatus(raw: string | undefined): ListStatus {
  return raw === "inactive" || raw === "all" ? raw : "active";
}

/** The `active` column condition for a status, or nothing for All. */
export function statusWhere(status: ListStatus): { active?: boolean } {
  if (status === "all") return {};
  return { active: status === "active" };
}

/**
 * GO1 (D-GO1-7): "Consent missing" — a guardian's consent is needed here and not
 * received. The same rule as `guardianConsentState(row) === "missing"`
 * (lib/guardian-consent.ts; `check:people` holds the two together): staff's own
 * answer, else the student's at sign-up.
 */
export const CONSENT_MISSING_WHERE = {
  guardianConsentMethod: null,
  OR: [{ guardianConsentNeeded: true }, { guardianConsentNeeded: null, user: { declaredUnder15: true } }],
} satisfies Prisma.StudentProfileWhereInput;

export function studentListFilterWhere(filters: {
  status: ListStatus;
  /** GO1: only students whose guardian's consent is missing. */
  consentMissing?: boolean;
  gradeId?: string | null;
  educationSystemId?: string | null;
  /** ADD7: the classes of one teacher, or one class. Both need the branch they are at. */
  place?: { centerId: string; teacherUserId?: string | null; classGroupId?: string | null };
  /** ADD7: only teachers' private students. */
  privateOnly?: boolean;
}): Prisma.StudentProfileWhereInput {
  const { centerId, teacherUserId, classGroupId } = filters.place ?? {};
  const inPlace =
    centerId && (teacherUserId || classGroupId)
      ? {
          enrollments: {
            some: {
              centerId,
              status: "ACTIVE" as const,
              ...(classGroupId ? { classGroupId } : {}),
              classGroup: { centerId, ...(teacherUserId ? { teacherId: teacherUserId } : {}) },
            },
          },
        }
      : {};
  return {
    ...statusWhere(filters.status),
    ...(filters.gradeId ? { gradeId: filters.gradeId } : {}),
    ...(filters.educationSystemId ? { educationSystemId: filters.educationSystemId } : {}),
    ...(filters.consentMissing ? CONSENT_MISSING_WHERE : {}),
    ...inPlace,
    ...(filters.privateOnly ? { privateAt: { not: null } } : {}),
  };
}

export type TeacherTaughtFilter = {
  subjectId?: string | null;
  gradeId?: string | null;
  educationSystemId?: string | null;
  /** Only classes that are active and not yet ended (by `today`). */
  currentOnly?: boolean;
  /** The branch's today (`todayInTimezone(centreTimeZone(settings))`), used by Current only. */
  today: Date;
};

/**
 * The "taught at this branch" condition on a teacher `Membership`, or
 * undefined when no subject, grade or Current only is set (every teacher).
 */
export function teacherTaughtWhere(
  centerId: string,
  filter: TeacherTaughtFilter,
): Prisma.MembershipWhereInput | undefined {
  if (!filter.subjectId && !filter.gradeId && !filter.educationSystemId && !filter.currentOnly) return undefined;
  const classWhere: Prisma.ClassGroupWhereInput = {
    centerId,
    ...(filter.subjectId ? { subjectId: filter.subjectId } : {}),
    ...(filter.gradeId ? { gradeId: filter.gradeId } : {}),
    ...(filter.educationSystemId ? { educationSystemId: filter.educationSystemId } : {}),
    ...(filter.currentOnly ? { active: true, endDate: { gte: filter.today } } : {}),
  };
  return { user: { taughtClasses: { some: classWhere } } };
}

export function teacherListFilterWhere(
  centerId: string,
  filters: { status: ListStatus } & TeacherTaughtFilter,
): Prisma.MembershipWhereInput {
  return { ...statusWhere(filters.status), ...(teacherTaughtWhere(centerId, filters) ?? {}) };
}
