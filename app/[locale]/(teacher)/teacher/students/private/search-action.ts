"use server";

import { getLocale } from "next-intl/server";

import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { getCurrentUser } from "@/lib/auth/session";
import { teacherActionScope } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { ownStudentsPage } from "@/lib/db/private-contact-list";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { parseActionArgs, searchArgs } from "@/lib/validation/action-args";

/** ADD7 — the live search of My private students: the signed-in teacher's own list, by the same rule as the page. */
export async function searchOwnStudentsAction(query: string): Promise<TypeAheadResult[]> {
  const user = await getCurrentUser();
  const args = parseActionArgs(searchArgs, [query]);
  if (!user || !args || args[0].length < 2) return [];
  const [locale, scope] = await Promise.all([getLocale(), teacherActionScope()]);
  const { rows } = await ownStudentsPage(prisma, {
    teacherUserId: user.id,
    teachesAt: (scope?.contexts ?? []).map((ctx) => ctx.center.id),
    locale,
    filter: { query: args[0] },
    skip: 0,
    take: 8,
  });
  return rows.map((row) => {
    const name = displayName(row, locale);
    return {
      id: row.id,
      primary: name,
      secondary: [row.studentCode, row.branch ? branchName(row.branch, locale) : null].filter(Boolean).join(" · "),
      href: ROUTES.teacherPrivateStudents({ q: row.studentCode ?? name }),
    };
  });
}
