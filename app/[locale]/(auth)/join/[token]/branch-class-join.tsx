import type { User } from "@prisma/client";
import { getLocale, getTranslations } from "next-intl/server";

import { joinClashes } from "@/app/[locale]/(student)/student/classes/clashes";
import { AuthCard } from "@/components/shared/auth-card";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { ClassJoinForm } from "@/components/student/class-join-form";
import { branchName } from "@/lib/branch-name";
import { catalogLabel, catalogLabelWithSelection } from "@/lib/catalog";
import { prisma } from "@/lib/db/client";
import { classLinkStudy, previewClassLink } from "@/lib/db/private-join-links";
import { buildJoinSummary } from "@/lib/join-summary";
import { displayName } from "@/lib/person-name";
import { ROUTES, phoneRecordsPath } from "@/lib/routes";
import { centerLogoSrc } from "@/lib/storage-paths";
import { joinStudy } from "@/lib/student-study";

/**
 * `/join/<token>` for a teacher's class **at a branch** (ADD6, D-ADD6-8; docs/04
 * §31.3), signed in: the branch, the teacher, the class with its times and
 * price, what the center gets and what only the teacher gets, then **Join**.
 * `previewClassLink` writes nothing and counts the open; the joining is
 * `joinClassByLinkAction`, which asks everything again.
 */
export async function BranchClassJoin({ user, token }: { user: User; token: string }) {
  const [t, tJoin, tErrors, locale] = await Promise.all([getTranslations("JoinLink.class"), getTranslations("JoinLink"), getTranslations("JoinLink.errors"), getLocale()]);
  const back = (
    <LinkButton href={ROUTES.selectCenter} variant="ghost" className="w-full text-text-secondary">
      {tJoin("backToHub")}
    </LinkButton>
  );
  const preview = await previewClassLink(prisma, { userId: user.id, token });
  if (!preview.ok) {
    return (
      <AuthCard title={t("title")}>
        <div className="flex flex-col gap-4">
          <FormMessage>{tErrors(preview.error)}</FormMessage>
          {back}
        </div>
      </AuthCard>
    );
  }

  const { branch, classGroup, centerId } = preview;
  const name = branchName(branch, locale);
  const opened = preview.alreadyEnrolled ? null : await classLinkStudy(prisma, token);
  const [clashes, study] = opened
    ? await Promise.all([
        joinClashes({
          kind: "class",
          centerId,
          classGroupId: classGroup.id,
          slots: classGroup.schedules,
          startDate: classGroup.startDate,
          endDate: classGroup.endDate,
        }),
        joinStudy(centerId, opened.target, "class"),
      ])
    : [[], []];
  const grade = opened ? catalogLabelWithSelection(locale, opened.target.grade) : classGroup.grade && catalogLabel(locale, classGroup.grade);
  const summary = await buildJoinSummary({
    locale,
    subjectName: classGroup.subject && catalogLabel(locale, classGroup.subject),
    gradeName: grade ?? null,
    branch: name,
    teacher: preview.teacher ? displayName(preview.teacher, locale) : "—",
    price: classGroup.price,
    schedules: classGroup.schedules,
    startDate: classGroup.startDate,
    endDate: classGroup.endDate,
  });

  return (
    <AuthCard title={t("title")} description={t("description")}>
      <div className="flex flex-col gap-5">
        <p className="text-sm text-text-secondary">{tJoin("signedInAs", { name: displayName(user, locale) })}</p>
        <div className="flex items-center gap-3">
          <BrandAvatar name={name} logoUrl={centerLogoSrc({ id: centerId, logoPath: branch.logoPath })} themeColor={branch.themeColor} size="lg" />
          <p className="min-w-0 text-base font-semibold break-words text-text-primary">{name}</p>
        </div>
        {preview.alreadyEnrolled ? (
          <>
            <FormMessage tone="info">{t("alreadyIn")}</FormMessage>
            <LinkButton href={ROUTES.studentClass(centerId, classGroup.id)} className="w-full">
              {t("openClass")}
            </LinkButton>
          </>
        ) : preview.answerFirst ? (
          <>
            <FormMessage tone="info">{t("answerFirst")}</FormMessage>
            <LinkButton href={phoneRecordsPath(ROUTES.joinLink(token))} className="w-full">
              {t("answer")}
            </LinkButton>
          </>
        ) : (
          <ClassJoinForm token={token} summary={{ ...summary, clashes, study }} standing={preview.standing} />
        )}
        {back}
      </div>
    </AuthCard>
  );
}
