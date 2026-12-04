import { getLocale, getTranslations } from "next-intl/server";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRating } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { nameInitial } from "@/lib/initials";

export type BranchTeacher = {
  teacherUserId: string;
  /** The branch's own name for them (rule 4). */
  name: string;
  /** Average out of 5, or null — never a count. */
  rating: number | null;
  /** Their page, when there is one (Explore's teacher page; Discover's arrives with Y16). */
  href?: string;
};

/**
 * A branch page's Teachers card (F5; Y15 shares it with the Discover branch
 * page): 44px rows — initial, the branch's name for the teacher, `★ 4.6` on
 * the end edge — two-up from `sm` and three from `lg` under the classes.
 */
export async function BranchTeachers({ teachers }: { teachers: BranchTeacher[] }) {
  const locale = await getLocale();
  const t = await getTranslations("Explore");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("branch.teachersTitle")}</CardTitle>
      </CardHeader>
      <CardContent>
        {teachers.length === 0 ? (
          <p className="text-sm text-text-muted">{t("branch.teachersEmpty")}</p>
        ) : (
          <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
            {teachers.map((teacher) => {
              const body = (
                <>
                  <span
                    aria-hidden
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-foreground"
                  >
                    {nameInitial(teacher.name)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">{teacher.name}</span>
                  {teacher.rating !== null ? (
                    <span className="shrink-0 text-xs font-medium text-text-muted">
                      {t("card.rating", { value: formatRating(teacher.rating, locale) })}
                    </span>
                  ) : null}
                </>
              );
              return (
                <li key={teacher.teacherUserId} className="min-w-0">
                  {teacher.href ? (
                    <Link
                      href={teacher.href}
                      className="flex min-h-11 items-center gap-3 rounded-lg px-2 focus-ring hover:bg-surface-hover"
                    >
                      {body}
                    </Link>
                  ) : (
                    <div className="flex min-h-11 items-center gap-3 px-2">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
