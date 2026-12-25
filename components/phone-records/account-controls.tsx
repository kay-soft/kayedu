"use client";

import { GraduationCap, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { alsoStudiesAction, undoNotMeAction } from "@/app/[locale]/(auth)/phone-record-actions";
import { usePhoneRecordsAnswer } from "@/components/phone-records/use-phone-records-answer";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { SubmitButton } from "@/components/shared/submit-button";

/** Takes a "Not me" or "Not mine" back within its 7 days (GO3, D-GO3-4; GO3B). */
export function UndoNotMeButton({ answerId, label }: { answerId: string; label: string }) {
  const t = useTranslations("PhoneRecords.account");
  const locale = useLocale();
  const [undo, pending] = usePhoneRecordsAnswer(undoNotMeAction);
  return (
    <form action={undo} className="shrink-0">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="answerId" value={answerId} />
      <SubmitButton variant="outline" disabled={pending}>
        <Undo2 className="size-4 rtl:-scale-x-100" aria-hidden />
        {t("undo")}
        <span className="sr-only">: {label}</span>
      </SubmitButton>
    </form>
  );
}

/** "I also study at a center" (GO3, D-GO3-8): pressed once, confirmed once. */
export function AlsoStudiesButton() {
  const t = useTranslations("PhoneRecords.account");
  const tShared = useTranslations("Shared");
  const locale = useLocale();
  const [save, pending] = usePhoneRecordsAnswer(alsoStudiesAction);
  return (
    <ConfirmAction
      label={t("also")}
      icon={<GraduationCap className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full sm:w-fit md:h-10"
      title={t("alsoTitle")}
      description={t("alsoBody")}
      confirmLabel={t("alsoConfirm")}
      cancelLabel={tShared("cancel")}
      tone="default"
      action={save}
      fields={{ locale }}
      disabled={pending}
    />
  );
}
