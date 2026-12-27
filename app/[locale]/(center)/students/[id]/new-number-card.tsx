"use client";

import { Phone } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { answerNewNumberAction } from "@/app/[locale]/(center)/students/actions";
import { Ltr } from "@/components/shared/ltr";
import { SubmitButton } from "@/components/shared/submit-button";
import { Card } from "@/components/ui/card";
import { formatPhone } from "@/lib/phone";
import { useDepartingActionState } from "@/lib/ui/action-feedback";
import { IDLE_PEOPLE_STATE } from "@/lib/validation/people";

/**
 * "This student has a new number" (GO3, D-GO3-9): the student confirmed it in
 * their own account and chose to send it here. *Use it* puts it on this
 * branch's record, *Ignore* leaves the record as it is.
 */
export function NewNumberCard({
  studentProfileId,
  newNumberId,
  phone,
}: {
  studentProfileId: string;
  newNumberId: string;
  phone: string;
}) {
  const t = useTranslations("Students.newNumber");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();
  const [, formAction, pending] = useDepartingActionState(answerNewNumberAction, IDLE_PEOPLE_STATE, {
    success: () => t("answered"),
    error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("generic")),
  });

  return (
    <Card className="px-(--card-spacing) sm:flex-row sm:items-center">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
        <Phone className="size-5" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="text-sm font-semibold text-text-primary">{t("title")}</h2>
        <p className="text-sm text-text-secondary">{t.rich("body", { phone: () => <Ltr>{formatPhone(phone)}</Ltr> })}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        {(["true", "false"] as const).map((use) => (
          <form key={use} action={formAction}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="studentProfileId" value={studentProfileId} />
            <input type="hidden" name="newNumberId" value={newNumberId} />
            <input type="hidden" name="use" value={use} />
            <SubmitButton variant={use === "true" ? undefined : "outline"} disabled={pending} className="h-11 w-full md:h-10 sm:w-auto">
              {t(use === "true" ? "use" : "ignore")}
            </SubmitButton>
          </form>
        ))}
      </div>
    </Card>
  );
}
