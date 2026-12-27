"use client";

import { useLocale, useTranslations } from "next-intl";

import { sharePhoneAction } from "@/app/[locale]/(auth)/phone-record-actions";
import { usePhoneRecordsAnswer } from "@/components/phone-records/use-phone-records-answer";
import { SubmitButton } from "@/components/shared/submit-button";

/** "Send it to your centers?" (GO3, D-GO3-9): asked once; No tells nobody. `centers` is already a list in the page's language. */
export function PhoneShareForm({ centers }: { centers: string }) {
  const t = useTranslations("PhoneRecords.share");
  const locale = useLocale();
  const [answer, pending] = usePhoneRecordsAnswer(sharePhoneAction);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm break-words text-text-secondary">{t("body", { centers })}</p>
      <div className="grid grid-cols-2 gap-2">
        {(["true", "false"] as const).map((send) => (
          <form key={send} action={answer}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="send" value={send} />
            <SubmitButton className="w-full" variant={send === "true" ? undefined : "outline"} disabled={pending}>
              {t(send === "true" ? "yes" : "no")}
            </SubmitButton>
          </form>
        ))}
      </div>
    </div>
  );
}
