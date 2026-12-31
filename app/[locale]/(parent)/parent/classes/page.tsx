import { getLocale, getTranslations } from "next-intl/server";
import { Users } from "lucide-react";

import { ChildHeading, selectedChild } from "@/app/[locale]/(parent)/parent/child-heading";
import { MyClassCards } from "@/components/student/my-classes";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { Card, CardContent } from "@/components/ui/card";
import { requireParentUser } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { centerTimeZone } from "@/lib/db/session-lifecycle";
import { myClassesAt } from "@/lib/my-classes";
import { ROUTES } from "@/lib/routes";

/**
 * The selected child's classes (Y17, D-Y17 item 4, spec §4.5 item 4) — the
 * student's My classes list, read-only: the same read (`myClassesAt`) against
 * that child's own branch profile, never a Leave button. The child is one of
 * `requireParentUser()`'s options (ACTIVE family links, active profiles at
 * accessible branches — F3), the `?child=` param re-checked against that list.
 * AA9 (T49): a child's classes in a teacher's workspace are shown too, as
 * private classes (backlog entry 57 is built).
 */
export default async function ParentClassesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireParentUser();
  const t = await getTranslations("StudentClasses");
  const tParent = await getTranslations("ParentPortal");
  const locale = await getLocale();

  const selected = selectedChild(session.children, (await searchParams).child);
  if (!selected) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("parentTitle")} description={t("parentSubtitle")} />
        <Card>
          <CardContent>
            <EmptyState
              icon={<Users />}
              tone="info"
              title={session.linkedChildren.length === 0 ? tParent("noChildren") : tParent("noBranchTitle")}
              description={t("parentNoChild")}
              action={<LinkButton href={ROUTES.parentHome}>{t("parentBack")}</LinkButton>}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const items = await myClassesAt(
    {
      centerId: selected.centerId,
      centerName: selected.centerName,
      studentProfileId: selected.studentProfileId,
      timeZone: await centerTimeZone(prisma, selected.centerId),
      // AA9 (T49): a child's workspace class is a private class.
      privateClass: selected.workspace,
      onlyTeachers: selected.onlyTeachers,
    },
    new Date(),
    locale,
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("parentTitle")} description={t("parentSubtitle")} />
      <ChildHeading options={session.children} selected={selected} />
      <ResultsRegion>
        <MyClassCards
          items={items}
          classHref={(item) => `${ROUTES.parentClass(item.classGroupId)}?child=${encodeURIComponent(selected.studentProfileId)}`}
          emptyTitle={t("parentEmpty")}
          emptyHint={t("parentEmptyHint")}
        />
      </ResultsRegion>
    </div>
  );
}
