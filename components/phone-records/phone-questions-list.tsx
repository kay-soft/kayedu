"use client";

import { Baby, Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { notMeAction, thatsMeAction } from "@/app/[locale]/(auth)/phone-record-actions";
import { myChildAction } from "@/app/[locale]/account/family-actions";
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
  /** BUG8 (D-BUG8-1): a teacher's private classes, and whose they are. */
  workspace: boolean;
  /** ADD7: at a center, set when the number is one a teacher typed for their private student. */
  teacher: string | null;
  /** ADD7: that teacher's classes the student is in there. */
  classes: string[];
  person: string;
  /** "Is this you?" — **That's me** is an answer. */
  forMe: boolean;
  /** GO3B (D-GO3B-10): "Is this your child?" — **My child** is an answer. */
  forChild: boolean;
  /** The record of a child linked to this account: asked once more. */
  childOfMine: boolean;
};

/**
 * "Is this you?" (GO3, D-GO3-2) — one row per record a branch wrote this
 * account's phone on, each with **That's me** and **Not me**. A parent is asked
 * "Is this your child?" instead (GO3B, D-GO3B-10) — **My child** and **Not
 * mine** — and a parent who also studies gets all three answers. Used by the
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
      {questions.some((question) => question.kind === "student" && question.forMe) ? (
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
  const [mine, linking] = usePhoneRecordsAnswer(myChildAction);
  const [no, refusing] = usePhoneRecordsAnswer(notMeAction);
  const place = question.workspace ? "workspace" : question.teacher ? "both" : "center";
  const pending = confirming || linking || refusing;
  const fields = { locale, recordId: question.recordId };
  const refusal = {
    icon: <X className="size-4" aria-hidden />,
    variant: "outline",
    triggerClassName: "h-11 w-full",
    cancelLabel: tShared("cancel"),
    tone: "default",
    fields,
    disabled: pending,
  } as const;

  return (
    <article className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3 sm:p-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold break-words text-text-primary">
          <bdi>{question.branch}</bdi>
        </p>
        {question.workspace ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm break-words text-text-secondary">
            {question.teacher ? t("privateWith", { teacher: question.teacher }) : null}
            <Badge variant="neutral">{t("privateClass")}</Badge>
          </p>
        ) : question.teacher ? (
          <p className="mt-0.5 text-sm break-words text-text-secondary">
            {[t("privateWith", { teacher: question.teacher }), ...question.classes].join(" · ")}
          </p>
        ) : null}
        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm break-words text-text-secondary">
          {question.person}
          {question.kind === "teacher" ? <Badge variant="neutral">{t("teacher")}</Badge> : null}
        </p>
      </div>
      <div className={question.forMe && question.forChild ? "grid gap-2 sm:grid-cols-3" : "grid grid-cols-2 gap-2"}>
        {!question.forMe ? null : question.childOfMine ? (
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
        {question.forChild ? (
          <form action={mine}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="recordId" value={question.recordId} />
            <SubmitButton className="w-full" variant={question.forMe ? "outline" : "default"} disabled={pending}>
              <Baby className="size-4" aria-hidden />
              {t("child")}
            </SubmitButton>
          </form>
        ) : null}
        {/* She says no to the question she was asked. */}
        {question.forMe ? (
          <ConfirmAction {...refusal} label={t("no")} title={t("noTitle")} description={t("noBody", { branch: question.branch, place })} action={no} />
        ) : (
          <ConfirmAction {...refusal} label={t("notMine")} title={t("noTitle")} description={t("notMineBody", { branch: question.branch, place })} action={no} />
        )}
      </div>
    </article>
  );
}
