"use client";

import { Ban, UserMinus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  teacherBlockStudentAction,
  teacherUnblockStudentAction,
} from "@/app/[locale]/(teacher)/teacher/students/actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Input } from "@/components/ui/input";
import { IDLE_TEACHER_STATE } from "@/lib/validation/teacher";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { newestAnswer } from "@/lib/ui/answers";

/**
 * Block/unblock this student from the current teacher (spec §4.2 items 2/3),
 * reusing the `StudentBlock` scope TEACHER mechanism from M3. `refId` is
 * always the acting teacher's own userId, resolved server-side — never a
 * value this form can influence.
 */
export function StudentBlockForm({
  centerId,
  studentProfileId,
  block,
}: {
  /** U7: the student's branch — re-resolved by the action, never trusted. */
  centerId: string;
  studentProfileId: string;
  block: { id: string; reason: string | null } | null;
}) {
  const t = useTranslations("TeacherStudents.block");
  const tErrors = useTranslations("TeacherStudents.errors");
  const locale = useLocale();

  const [blockState, blockAction] = useGuardedActionState(teacherBlockStudentAction, IDLE_TEACHER_STATE);
  const [unblockState, unblockAction] = useGuardedActionState(
    teacherUnblockStudentAction,
    IDLE_TEACHER_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(blockState, { success: tToast("studentBlocked") });
  useActionFeedback(unblockState, { success: tToast("studentUnblocked") });

  const answer = newestAnswer(blockState, unblockState);
  const error = answer.error;

  if (block) {
    return (
      <div className="flex flex-col gap-3">
        {error ? <AnswerMessage answer={answer}>{tErrors(error)}</AnswerMessage> : null}
        <p className="text-sm text-text-secondary">
          {block.reason ? t("blockedWithReason", { reason: block.reason }) : t("blocked")}
        </p>
        <form action={unblockAction}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="centerId" value={centerId} />
          <input type="hidden" name="blockId" value={block.id} />
          <SubmitButton variant="outline">
            <UserMinus className="size-4" />
            {t("unblock")}
          </SubmitButton>
        </form>
      </div>
    );
  }

  return (
    <form action={blockAction} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      {error ? <AnswerMessage answer={answer} className="sm:basis-full">{tErrors(error)}</AnswerMessage> : null}
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="centerId" value={centerId} />
      <input type="hidden" name="studentProfileId" value={studentProfileId} />

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <label htmlFor="block-reason" className="text-xs font-medium text-text-secondary">
          {t("reason")}
        </label>
        <Input id="block-reason" name="reason" maxLength={200} placeholder={t("reasonPlaceholder")} />
      </div>

      <SubmitButton variant="destructive">
        <Ban className="size-4" />
        {t("block")}
      </SubmitButton>
    </form>
  );
}
