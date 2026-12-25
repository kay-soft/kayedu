import { UserRoundSearch } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { LinkButton } from "@/components/shared/link-button";
import { Card } from "@/components/ui/card";
import { myPhoneQuestions } from "@/lib/auth/my-phone-questions";
import { askedAbout } from "@/lib/phone-question-view";
import { phoneRecordsPath } from "@/lib/routes";

/**
 * The home page's card (GO3, D-GO3-2): "a center has a record with your phone
 * number", with one link to the questions. Nothing when nothing is asked. It
 * only links — the parent portal writes nothing of its own (D-GO1-9). `next` is
 * the page it is on, where the answers lead back to.
 */
export async function PhoneQuestionsNotice({ userId, next }: { userId: string; next: string }) {
  const questions = await myPhoneQuestions(userId);
  if (questions.length === 0) return null;
  const t = await getTranslations("PhoneRecords.notice");
  return (
    <Card className="px-(--card-spacing) sm:flex-row sm:items-center">
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-info-bg text-info-fg max-sm:hidden">
        <UserRoundSearch className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold text-text-primary">{t("title", { count: questions.length })}</h2>
        <p className="mt-0.5 text-sm text-text-secondary">{t(`body.${askedAbout(questions)}`)}</p>
      </div>
      <LinkButton href={phoneRecordsPath(next)} variant="default" className="w-full sm:w-auto">
        {t("open")}
      </LinkButton>
    </Card>
  );
}
