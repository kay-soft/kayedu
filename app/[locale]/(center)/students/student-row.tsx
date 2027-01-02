"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { previewStudentLeavingAction, setStudentActiveAction } from "@/app/[locale]/(center)/students/actions";
import { StudentTick } from "@/app/[locale]/(center)/students/student-bulk";
import { StudentLeavingLines } from "@/components/center/leaving-lines";
import { PrivateContactNote, PrivateStudentBadge, SameNameBadge } from "@/components/center/private-student";
import { ContactButton } from "@/components/student-contact/contact-button";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Ltr } from "@/components/shared/ltr";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { IDLE_PEOPLE_STATE } from "@/lib/validation/people";
import type { StudentLeavingAnswer } from "@/lib/validation/student-leaving";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

export type StudentRowData = {
  studentProfileId: string;
  name: string;
  studentCode: string;
  gradeName: string | null;
  /** The student's own phone, else their email. */
  contact: string | null;
  /** The parent's phone, only when the student has neither — always labelled as the parent's (BUG3). */
  parentContact: string | null;
  /** ADD6: a teacher's private student: whose. The branch has no contact for them. */
  privateOf?: string[];
  /** ADD6: another student here has this name and grade, and one of the two is private. */
  sameName: boolean;
  active: boolean;
};

/** One student. Stacked card below `md`, table row from `md` up (docs/04 §6). */
export function StudentRow({
  student,
  canManage,
}: {
  student: StudentRowData;
  canManage: boolean;
}) {
  const t = useTranslations("Students");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(
    setStudentActiveAction,
    IDLE_PEOPLE_STATE,
  );
  // UP2: what deactivating takes them out of, asked as the window opens.
  const [leaving, setLeaving] = useState<StudentLeavingAnswer | null>(null);
  const asked = useRef(0);
  async function askLeaving() {
    const turn = ++asked.current;
    setLeaving(null);
    const answer = await previewStudentLeavingAction({ locale, studentProfileId: student.studentProfileId }).catch(() => ({ error: "generic" }));
    if (turn === asked.current) setLeaving(answer);
  }
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, {
    success: () => tToast(student.active ? "studentActivated" : "studentDeactivated"),
  });

  return (
    <li className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border p-3 tbl:flex tbl:items-center tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3 tbl:transition-ui tbl:hover:bg-surface-hover">
      <div className="flex min-w-0 flex-col tbl:w-24 tbl:shrink-0">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.code")}
        </span>
        <span className="truncate text-sm tabular-nums text-text-secondary">
          <Ltr>{student.studentCode}</Ltr>
        </span>
      </div>

      <div className="order-first col-span-2 flex min-w-0 items-start gap-3 tbl:order-none tbl:col-span-1 tbl:flex-1 tbl:items-center">
        <StudentTick studentProfileId={student.studentProfileId} name={student.name} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="sr-only">
            {t("columns.name")}
          </span>
          <Link
            href={ROUTES.centerStudent(student.studentProfileId)}
            className="break-words rounded-sm text-base font-semibold text-brand focus-ring hover:underline tbl:text-sm tbl:font-medium"
          >
            {student.name}
          </Link>
          {student.privateOf || student.sameName ? (
            <span className="mt-1 flex min-w-0 flex-wrap gap-1.5">
              {student.privateOf ? <PrivateStudentBadge teachers={student.privateOf} /> : null}
              {student.sameName ? <SameNameBadge /> : null}
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.grade")}
        </span>
        <span className="text-sm break-words text-text-secondary">
          {student.gradeName ?? "—"}
        </span>
      </div>

      <div className="col-span-2 flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.contact")}
        </span>
        <span className="text-sm break-words text-text-secondary">
          {student.privateOf ? (
            <PrivateContactNote teachers={student.privateOf} />
          ) : student.parentContact ? (
            t.rich("parentContact", { phone: () => <Ltr>{student.parentContact}</Ltr> })
          ) : (
            <Ltr>{student.contact ?? "—"}</Ltr>
          )}
        </span>
      </div>

      <div className="self-center tbl:w-24 tbl:shrink-0">
        <Badge variant={student.active ? "success" : "neutral"}>
          {student.active ? tCommon("active") : tCommon("inactive")}
        </Badge>
      </div>

      {/* UI1: a rare verb stays quiet and small, on the card's last line beside the status. */}
      <div className="flex shrink-0 items-center justify-end gap-1 tbl:w-44">
        {/* ADD3: the page behind `student.manage` shows this phone already; the numbers come on a press. */}
        {canManage && !student.privateOf ? <ContactButton studentProfileId={student.studentProfileId} name={student.name} icon /> : null}
        {canManage ? (
          student.active ? (
            // Deactivating asks first (docs/04 §14.6); activating is one tap.
            <ConfirmAction
              label={tCommon("deactivate")}
              variant="ghost"
              triggerClassName="-me-2 h-11 px-3 text-text-secondary md:h-10"
              title={t("deactivateConfirm.title", { name: student.name })}
              description={t("deactivateConfirm.body")}
              action={formAction}
              fields={{ locale, studentProfileId: student.studentProfileId }}
              onOpen={() => void askLeaving()}
            >
              <div aria-live="polite">
                {leaving?.plan ? (
                  <StudentLeavingLines name={student.name} plan={leaving.plan} />
                ) : leaving?.error ? (
                  <p className="text-sm text-danger-fg">{tErrors(leaving.error)}</p>
                ) : (
                  <p className="flex items-center gap-2 text-sm text-text-secondary">
                    <Spinner />
                    {t("bulk.counting")}
                  </p>
                )}
              </div>
            </ConfirmAction>
          ) : (
            <form action={formAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="studentProfileId" value={student.studentProfileId} />
              <input type="hidden" name="active" value="true" />
              <Button type="submit" variant="ghost" className="-me-2 h-11 px-3 md:h-10">
                {tCommon("activate")}
              </Button>
            </form>
          )
        ) : null}
      </div>

      {state.error ? (
        <div className="col-span-2 tbl:w-full tbl:basis-full">
          <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage>
        </div>
      ) : null}
    </li>
  );
}
