import { getLocale, getTranslations } from "next-intl/server";

import { OnboardingFlow } from "@/app/[locale]/(student)/student/onboarding/onboarding-flow";
import { PhoneQuestionsNotice } from "@/components/phone-records/phone-questions-notice";
import { PageHeader } from "@/components/shared/page-header";
import { getCurrentUser } from "@/lib/auth/session";
import { listCatalogEducationSystems, listCatalogGrades } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { FAMILY_LIMITS, familyForAccount } from "@/lib/db/parents";
import { parentCodeSlipTexts } from "@/lib/family-slip";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { studyPickerData } from "@/lib/student-grade-options";
import { displayName } from "@/lib/person-name";

/**
 * "Your studies" (F4, docs/00 §4.3 item 0, docs/04 §11.23) — where a person who
 * signed up as a student lands while they have no branch and no account
 * grade: their grade and education system (AA4: both required), then an optional "Invite a parent"
 * (F3's own action, skippable), then Discover. It is an ordinary page of the
 * student portal — the sidebar is there, nothing is gated behind it — and it
 * writes the account's grade and system only; no branch record exists yet to touch.
 */
export default async function StudentOnboardingPage() {
  const locale = await getLocale();
  const user = await getCurrentUser();
  if (!user) redirect({ href: ROUTES.login, locale });

  const [t, tCommon, grades, systems, family, slip] = await Promise.all([
    getTranslations("Onboarding.student"),
    getTranslations("Settings.common"),
    listCatalogGrades(prisma, false),
    listCatalogEducationSystems(prisma, false),
    familyForAccount(prisma, user!.id),
    parentCodeSlipTexts(),
  ]);

  const data = studyPickerData(locale, { grades, systems }, user!, tCommon("inactive"));
  // Step 2 is offered only where F3's "Invite a parent" would work: the
  // student view applies and a slot is free.
  const canInviteParent =
    family.showStudentView && family.slotsUsed < FAMILY_LIMITS.slotsPerStudent;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <PageHeader title={t("title")} description={t("description")} />
      {/* GO3 (D-GO3-2): a centre may have registered this student already. */}
      <PhoneQuestionsNotice userId={user!.id} next="/" />
      <OnboardingFlow
        data={data}
        gradeId={user!.gradeId ?? ""}
        educationSystemId={user!.educationSystemId ?? ""}
        canInviteParent={canInviteParent}
        copy={{ branchName: null, studentName: displayName(user!, locale), ...slip }}
      />
    </div>
  );
}
