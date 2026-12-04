import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { selectedChild } from "@/app/[locale]/(parent)/parent/child-heading";
import { MyClassOverview, MyClassSessionsCard, classTitle } from "@/components/student/my-classes";
import { PageHeader } from "@/components/shared/page-header";
import { requireParentUser } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { centerTimeZone } from "@/lib/db/session-lifecycle";
import { myClassDetailAt } from "@/lib/my-classes";
import { ROUTES } from "@/lib/routes";
import { dateKey } from "@/lib/scheduling";

/**
 * One of the selected child's classes (Y17, D-Y17 item 4), read-only: the
 * student's class page without Leave and without the exams and homework
 * columns — a parent sees no assessment in v1 (D-W11, backlog entry 39), so
 * this page reads none. Its next 3 sessions link to the parent's schedule on
 * that day for this child. A class the child is not ACTIVE in is a 404.
 */
export default async function ParentClassPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireParentUser();
  const { classId } = await params;
  const selected = selectedChild(session.children, (await searchParams).child);
  if (!selected) notFound();

  const locale = await getLocale();
  const t = await getTranslations("StudentClasses");
  const detail = await myClassDetailAt(
    {
      centerId: selected.centerId,
      centerName: selected.centerName,
      studentProfileId: selected.studentProfileId,
      timeZone: await centerTimeZone(prisma, selected.centerId),
      privateClass: false,
    },
    classId,
    new Date(),
    locale,
  );
  if (!detail) notFound();
  const child = encodeURIComponent(selected.studentProfileId);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={classTitle(detail, t("untitled"))}
        description={t("parentPlaceLine", { child: selected.childName, place: detail.centerName, teacher: detail.teacherName })}
        back={{ href: `${ROUTES.parentClasses}?child=${child}`, label: t("back") }}
      />
      <MyClassOverview detail={detail} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <MyClassSessionsCard
          sessions={detail.upcoming}
          sessionHref={(row) => `${ROUTES.parentHome}?child=${child}&date=${dateKey(row.date)}`}
        />
      </div>
    </div>
  );
}
