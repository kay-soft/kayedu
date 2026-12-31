import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { StudentReportPage } from "@/components/student-report/report-views";
import { requireParentUser } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { centerTimeZone } from "@/lib/db/session-lifecycle";
import { ROUTES } from "@/lib/routes";
import { reportQuerySchema } from "@/lib/validation/parent-report";

/**
 * **Print this month** (ADD4, D-ADD4-8): the same page for the parent, one place
 * at a time. The child's record is looked up among the ones this parent opens
 * (GO3B, `activeChildLinks`), so any other id is not found. No comment, nobody to
 * send it to, and nothing is written.
 */
export default async function ParentReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireParentUser();
  const [search, t] = await Promise.all([searchParams, getTranslations("StudentReport")]);
  const { child } = reportQuerySchema.parse(search);
  const record = session.children.find((option) => option.studentProfileId === child);
  if (!record) notFound();

  return (
    <StudentReportPage
      centerId={record.centerId}
      floor={null}
      zone={await centerTimeZone(prisma, record.centerId)}
      search={search}
      path={ROUTES.parentReport}
      keep={{ child: record.studentProfileId }}
      backHref={`${ROUTES.parentPerformance}?child=${record.studentProfileId}`}
      backLabel={t("backToPerformance")}
      studentProfileId={record.studentProfileId}
      onlyTeachers={record.onlyTeachers}
      forStaff={null}
    />
  );
}
