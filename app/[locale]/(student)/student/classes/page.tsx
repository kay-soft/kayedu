import { getLocale, getTranslations } from "next-intl/server";

import { loadMyClasses } from "@/app/[locale]/(student)/student/classes/data";
import { LeaveClassButton } from "@/app/[locale]/(student)/student/reservations/leave-class-button";
import { MyClassCards } from "@/components/student/my-classes";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { requireStudentUser } from "@/lib/auth/tenant";
import { ROUTES } from "@/lib/routes";

/**
 * My classes (Y17, D-Y17 item 1, spec §4.3 item 1d): every running class the
 * student is ACTIVE in, across every branch and their private classes (W8b),
 * read through their own profiles only. Each card opens the class's page and
 * carries U8's Leave class — the same dialog and rules, branch and private
 * class alike (`leaveClass` already ends a workspace enrolment, W8b item 10).
 */
export default async function StudentClassesPage() {
  const session = await requireStudentUser();
  const t = await getTranslations("StudentClasses");
  const locale = await getLocale();
  const items = await loadMyClasses(session.user.id, new Date(), locale);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <MyClassCards
        items={items}
        classHref={(item) => ROUTES.studentClass(item.centerId, item.classGroupId)}
        renderAction={(item) => (
          <LeaveClassButton centerId={item.centerId} classGroupId={item.classGroupId} fullWidth />
        )}
        emptyTitle={t("empty")}
        emptyHint={t("emptyHint")}
        emptyAction={<LinkButton href={ROUTES.studentDiscover}>{t("findClass")}</LinkButton>}
      />
    </div>
  );
}
