import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:people` and `check:reception` exercise
// this module outside the Next.js runtime.
import { arabicName, englishName, localDisplayName, localPersonName } from "../person-name.ts";
import { rankPeople, studentSearchWhere, teacherSearchWhere, type StudentSearchOptions } from "../search.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * AA14 (U1, D-AA14-5) — a search's **order**, over the rows `lib/search.ts`
 * matched: exact code, code prefix, exact phone, phone, name, then the name the
 * page shows. Prisma cannot order by that, so the matches are read as light
 * rows (names, code, phones), ordered here, and only the page asked for is read
 * in full. Always `centerId`-scoped; the rule itself is `lib/search.ts`'s.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Matches ordered per search. More than this and the order is only within the first ones by code / newest. */
export const SEARCH_ORDER_CAP = 2000;

const NAME_COLUMNS = { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const;

type NameRow = { firstName: string | null; lastName: string | null; firstNameAr: string | null; lastNameAr: string | null };
type StudentOrderRow = NameRow & {
  studentCode: string;
  phone: string | null;
  altPhone?: string | null;
  parentPhone: string | null;
  user: NameRow;
};
type TeacherOrderRow = NameRow & { phone: string | null; altPhone?: string | null; user: NameRow };

/** Students already read (one branch's, or several branches' merged), in the search's order. */
export function rankStudents<T extends StudentOrderRow>(query: string, rows: readonly T[], locale: string): T[] {
  return rankPeople(
    query,
    rows,
    (row) => {
      const local = localPersonName(row, row.user);
      return {
        person: {
          names: [englishName(local), arabicName(local)],
          codes: [row.studentCode],
          phones: [row.phone, row.altPhone, row.parentPhone],
        },
        name: localDisplayName(row, row.user, locale),
      };
    },
    locale,
  );
}

export function rankTeachers<T extends TeacherOrderRow>(query: string, rows: readonly T[], locale: string): T[] {
  return rankPeople(
    query,
    rows,
    (row) => {
      const local = localPersonName(row, row.user);
      return {
        person: { names: [englishName(local), arabicName(local)], phones: [row.phone, row.altPhone] },
        name: localDisplayName(row, row.user, locale),
      };
    },
    locale,
  );
}

const STUDENT_ORDER_SELECT = {
  id: true,
  studentCode: true,
  phone: true,
  altPhone: true,
  parentPhone: true,
  ...NAME_COLUMNS,
  user: { select: NAME_COLUMNS },
} satisfies Prisma.StudentProfileSelect;

export type StudentMatch = Prisma.StudentProfileGetPayload<{ select: typeof STUDENT_ORDER_SELECT }>;

/** Every student of this branch a query finds, as light rows in the search's order. Nothing typed: nobody. */
export async function studentMatches(
  db: Db,
  centerId: string,
  input: { query: string; where?: Prisma.StudentProfileWhereInput; options?: StudentSearchOptions; locale: string },
): Promise<StudentMatch[]> {
  const search = studentSearchWhere(input.query, input.options);
  if (!search) return [];
  const rows = await db.studentProfile.findMany({
    where: scopedWhere(centerId, { AND: [input.where ?? {}, search] }),
    orderBy: [{ studentCode: "asc" }, { id: "asc" }],
    take: SEARCH_ORDER_CAP,
    select: STUDENT_ORDER_SELECT,
  });
  return rankStudents(input.query, rows, input.locale);
}

const TEACHER_ORDER_SELECT = {
  id: true,
  phone: true,
  altPhone: true,
  ...NAME_COLUMNS,
  user: { select: NAME_COLUMNS },
} satisfies Prisma.MembershipSelect;

/** The TEACHER memberships of this branch a query finds, in the search's order. Nothing typed: nobody. */
export async function teacherMatches(
  db: Db,
  centerId: string,
  input: { query: string; where?: Prisma.MembershipWhereInput; locale: string },
): Promise<Prisma.MembershipGetPayload<{ select: typeof TEACHER_ORDER_SELECT }>[]> {
  const search = teacherSearchWhere(input.query);
  if (!search) return [];
  const rows = await db.membership.findMany({
    where: scopedWhere(centerId, { AND: [input.where ?? {}, search], role: "TEACHER" as const }),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: SEARCH_ORDER_CAP,
    select: TEACHER_ORDER_SELECT,
  });
  return rankTeachers(input.query, rows, input.locale);
}

/** Rows read by id, put back in the order of the ids. */
export function inIdOrder<T extends { id: string }>(ids: readonly string[], rows: readonly T[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}
