"use client";

import { Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { notMeAction, thatsMeAction } from "@/app/[locale]/(auth)/phone-record-actions";
import { usePhoneRecordsAnswer } from "@/components/phone-records/use-phone-records-answer";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";

/** What a question shows, and nothing else (D-GO3-2): the branch and the name on its record, both in the page's language. */
export type PhoneQuestionView = {
  recordId: string;
  kind: "student" | "teacher";
  branch: string;
  person: string;
  /** The record of a child linked to this account: asked once more. */
  childOfMine: boolean;
};

/**
 * "Is this you?" (GO3, D-GO3-2) — one row per record a branch wrote this
 * account's phone on, each with **That's me** and **Not me**. Used by the
 * questions page and by Account.
 */
export function PhoneQuestionsList({ questions, oneTeacher }: { questions: PhoneQuestionView[]; oneTeacher: boolean }) {
  const t = useTranslations("PhoneRecords");
  return (
    <div className="flex flex-col gap-3">
      {oneTeacher ? <FormMessage tone="info">{t("oneTeacher")}</FormMessage> : null}
      <ul className="flex flex-col gap-3">
        {questions.map((question) => (
          <li key={question.recordId}>
            <QuestionRow question={question} />
          </li>
        ))}
      </ul>
      {questions.some((question) => question.kind === "student") ? (
        <p className="text-xs text-text-secondary">{t("siblings")}</p>
      ) : null}
    </div>
  );
}

function QuestionRow({ question }: { question: PhoneQuestionView }) {
  const t = useTranslations("PhoneRecords");
  const tShared = useTranslations("Shared");
  const locale = useLocale();
  const [yes, confirming] = usePhoneRecordsAnswer(thatsMeAction);
  const [no, refusing] = usePhoneRecordsAnswer(notMeAction);
  const pending = confirming || refusing;
  const fields = { locale, recordId: question.recordId };

  return (
    <article className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3 sm:p-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold break-words text-text-primary">{question.branch}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm break-words text-text-secondary">
          {question.person}
          {question.kind === "teacher" ? <Badge variant="neutral">{t("teacher")}</Badge> : null}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {question.childOfMine ? (
          <ConfirmAction
            label={t("yes")}
            icon={<Check className="size-4" aria-hidden />}
            variant="default"
            triggerClassName="h-11 w-full"
            title={t("childTitle")}
            description={t("childBody")}
            cancelLabel={tShared("cancel")}
            tone="default"
            action={yes}
            fields={fields}
            disabled={pending}
          />
        ) : (
          <form action={yes}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="recordId" value={question.recordId} />
            <SubmitButton className="w-full" disabled={pending}>
              <Check className="size-4" aria-hidden />
              {t("yes")}
            </SubmitButton>
          </form>
        )}
        <ConfirmAction
          label={t("no")}
          icon={<X className="size-4" aria-hidden />}
          variant="outline"
          triggerClassName="h-11 w-full"
          title={t("noTitle")}
          description={t("noBody", { branch: question.branch })}
          cancelLabel={tShared("cancel")}
          tone="default"
          action={no}
          fields={fields}
          disabled={pending}
        />
      </div>
    </article>
  );
}
