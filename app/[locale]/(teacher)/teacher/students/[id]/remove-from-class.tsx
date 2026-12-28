"use client";

import { UserMinus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { removeOwnStudentAction } from "@/app/[locale]/(teacher)/teacher/students/manage-actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useDepartingActionState } from "@/lib/ui/action-feedback";
import { IDLE_TEACHER_STUDENT_STATE } from "@/lib/validation/teacher-students";

/**
 * BUG5 (note 26): the teacher takes this student out of one of their own
 * classes, from now on. The row leaves the page with its answer, so the result
 * is said in a toast (`useDepartingActionState`).
 */
export function RemoveFromClass({
  centerId,
  classGroupId,
  studentProfileId,
  className,
}: {
  /** The student's branch — re-resolved by the action, never trusted. */
  centerId: string;
  classGroupId: string;
  studentProfileId: string;
  /** The class's name, for the question. */
  className: string;
}) {
  const t = useTranslations("TeacherStudents.classes");
  const tErrors = useTranslations("TeacherAddStudent.errors");
  const locale = useLocale();
  const [, action, pending] = useDepartingActionState(removeOwnStudentAction, IDLE_TEACHER_STUDENT_STATE, {
    success: () => t("removed"),
    error: (key) => tErrors(key),
  });
  return (
    <ConfirmAction
      label={t("remove")}
      icon={<UserMinus className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full sm:w-auto"
      title={t("removeTitle", { class: className })}
      description={t("removeBody")}
      action={action}
      disabled={pending}
      fields={{ locale, centerId, classGroupId, studentProfileId }}
    />
  );
}
