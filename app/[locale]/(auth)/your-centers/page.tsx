import type { Metadata } from "next";
import { UserRoundSearch } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { PhoneQuestionsList } from "@/components/phone-records/phone-questions-list";
import { PhoneShareForm } from "@/components/phone-records/phone-share-form";
import { AuthCard } from "@/components/shared/auth-card";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { myPhoneQuestions } from "@/lib/auth/my-phone-questions";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { shareAsk } from "@/lib/db/student-phone";
import { redirect } from "@/lib/i18n/navigation";
import { askedAbout, centerList, phoneQuestionViews } from "@/lib/phone-question-view";
import { ROUTES, phoneRecordsPath, safeNextPath } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const [t, user] = await Promise.all([getTranslations("PhoneRecords"), getCurrentUser()]);
  return { title: t(`title.${askedAbout(user ? await myPhoneQuestions(user.id) : [])}`) };
}

/**
 * "Is this you?" (GO3, D-GO3-2): every record a branch wrote this account's
 * phone on, in one list, right after the phone is confirmed — and later from
 * the home page and the bell. It never stands in the way: "Answer later" goes
 * on, and with nothing left to answer it goes on by itself (`?next=`). A parent
 * is asked "Is this your child?" instead (GO3B, D-GO3B-10).
 */
export default async function YourCentersPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const locale = await getLocale();
  const { next } = await searchParams;
  const target = safeNextPath(next);
  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: `${ROUTES.login}?next=${encodeURIComponent(phoneRecordsPath(target ?? undefined))}`, locale });
    return null;
  }

  const [questions, share, t] = await Promise.all([myPhoneQuestions(user.id), shareAsk(prisma, user.id), getTranslations("PhoneRecords")]);
  const nothing = questions.length === 0 && !share;
  if (nothing && target) redirect({ href: target, locale });

  if (nothing) {
    return (
      <AuthCard title={t("account.title")}>
        <EmptyState
          icon={<UserRoundSearch />}
          title={t("emptyTitle")}
          description={t("emptyBody")}
          className="px-0 py-4 sm:py-6"
          action={
            <LinkButton href="/" variant="default" className="w-full sm:w-auto">
              {t("continue")}
            </LinkButton>
          }
        />
      </AuthCard>
    );
  }

  const about = askedAbout(questions);
  const shareForm = share ? <PhoneShareForm centers={centerList(share.centers, locale)} /> : null;
  return (
    <div className="flex flex-col gap-4">
      {questions.length > 0 ? (
        <AuthCard title={t(`title.${about}`)} description={t(`description.${about}`)}>
          <PhoneQuestionsList {...phoneQuestionViews(questions, locale)} />
          {shareForm ? (
            <section className="flex flex-col gap-2 border-t border-border pt-6">
              <h2 className="text-base font-semibold text-text-primary">{t("share.title")}</h2>
              {shareForm}
            </section>
          ) : null}
        </AuthCard>
      ) : (
        <AuthCard title={t("share.title")}>{shareForm}</AuthCard>
      )}
      <LinkButton href={target ?? "/"} variant="ghost" className="w-full">
        {t("later")}
      </LinkButton>
    </div>
  );
}
