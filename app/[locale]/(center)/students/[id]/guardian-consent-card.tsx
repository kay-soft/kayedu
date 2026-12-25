"use client";

import { useLocale, useTranslations } from "next-intl";
import { FileCheck2, Printer, X } from "lucide-react";

import { changeGuardianConsentAction } from "@/app/[locale]/(center)/students/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DetailRow } from "@/components/shared/field";
import { LinkButton } from "@/components/shared/link-button";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import type { GuardianConsentState } from "@/lib/guardian-consent";
import { ROUTES } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_PEOPLE_STATE } from "@/lib/validation/people";

const STATE_BADGE = { received: "success", missing: "warning", notNeeded: "neutral", unknown: "neutral" } as const;

/**
 * "Guardian consent" on a student's page (GO1, D-GO1-7): is it needed, was it
 * received (how, when, by whom), and the form to print. Staff record a signed
 * paper; a linked parent's own confirmation arrives by itself. It blocks
 * nothing. `readOnly` in support mode: KayEdu never answers for a guardian.
 */
export function GuardianConsentCard({
  studentProfileId,
  state,
  needed,
  declaredUnder15,
  received,
  readOnly,
}: {
  studentProfileId: string;
  state: GuardianConsentState;
  needed: boolean | null;
  declaredUnder15: boolean | null;
  received: { method: "SIGNED_PAPER" | "PARENT_PORTAL"; date: string; by: string | null } | null;
  readOnly: boolean;
}) {
  const t = useTranslations("Students.consent");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();
  const [result, formAction] = useGuardedActionState(changeGuardianConsentAction, IDLE_PEOPLE_STATE);
  useActionFeedback(result, {
    success: t("saved"),
    error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("generic")),
  });
  const fields = (change: string) => ({ locale, studentProfileId, change });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Badge variant={STATE_BADGE[state]}>{t(`state.${state}`)}</Badge>
        <div className="mt-2">
          <DetailRow
            label={t("neededLabel")}
            value={needed === null ? t("neededUnknown") : needed ? t("neededYes") : t("neededNo")}
          />
          {received ? (
            <>
              <DetailRow label={t("receivedLabel")} value={t(`method.${received.method}`)} />
              <DetailRow label={t("receivedOn")} value={received.date} />
              <DetailRow label={received.method === "PARENT_PORTAL" ? t("confirmedBy") : t("recordedBy")} value={received.by} />
            </>
          ) : null}
        </div>
        {declaredUnder15 !== null ? (
          <p className="mt-2 text-xs text-text-secondary">{t(declaredUnder15 ? "fromStudent" : "fromStudentNo")}</p>
        ) : null}
        {state === "missing" ? <p className="mt-1 text-xs text-text-secondary">{t("nothingBlocked")}</p> : null}
      </div>

      {readOnly ? (
        <p className="text-xs text-text-secondary">{t("supportNote")}</p>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {received ? (
            <ConfirmAction
              label={t("remove")}
              icon={<X className="size-4" aria-hidden />}
              variant="outline"
              triggerClassName="w-full sm:w-auto"
              title={t("removeTitle")}
              description={t("removeBody")}
              action={formAction}
              fields={fields("removed")}
            />
          ) : (
            <>
              <ConfirmAction
                label={t("markReceived")}
                icon={<FileCheck2 className="size-4" aria-hidden />}
                variant={state === "missing" ? "default" : "outline"}
                triggerClassName="w-full sm:w-auto"
                title={t("receivedTitle")}
                description={t("receivedBody")}
                action={formAction}
                fields={fields("received")}
                tone="default"
              />
              {needed !== true ? <NeededButton action={formAction} fields={fields("needed")} label={t("markNeeded")} /> : null}
              {needed !== false ? <NeededButton action={formAction} fields={fields("notNeeded")} label={t("markNotNeeded")} /> : null}
            </>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <p className="text-sm font-medium text-text-primary">{t("printTitle")}</p>
        <p className="text-xs text-text-secondary">{t("printHint")}</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {(["ar", "en"] as const).map((language) => (
            <LinkButton
              key={language}
              href={ROUTES.centerStudentConsent(studentProfileId, language)}
              variant="outline"
              className="w-full sm:w-auto"
            >
              <Printer className="size-4" aria-hidden />
              {t(language === "ar" ? "printAr" : "printEn")}
            </LinkButton>
          ))}
        </div>
      </div>
    </div>
  );
}

function NeededButton({
  action,
  fields,
  label,
}: {
  action: (formData: FormData) => void;
  fields: Record<string, string>;
  label: string;
}) {
  return (
    <form action={action}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <SubmitButton variant="ghost" className="w-full sm:w-auto">
        {label}
      </SubmitButton>
    </form>
  );
}
