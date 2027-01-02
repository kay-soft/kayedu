"use client";

import { useLocale, useTranslations } from "next-intl";

import { setTeacherActiveAction } from "@/app/[locale]/(center)/teachers/actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Ltr } from "@/components/shared/ltr";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/i18n/navigation";
import { formatPhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { IDLE_PEOPLE_STATE } from "@/lib/validation/people";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

export type TeacherRowData = {
  membershipId: string;
  name: string;
  email: string | null;
  phone: string | null;
  active: boolean;
  /** Blocked students on this teacher's list, shown as a count. */
  blockCount: number;
};

/**
 * One teacher. A stacked card below `md` and a table row from `md` up — a
 * primary list is never side-scrolled (docs/04 §6).
 */
export function TeacherRow({
  teacher,
  canManage,
}: {
  teacher: TeacherRowData;
  canManage: boolean;
}) {
  const t = useTranslations("Teachers");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(
    setTeacherActiveAction,
    IDLE_PEOPLE_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, {
    success: () => tToast(teacher.active ? "teacherActivated" : "teacherDeactivated"),
  });

  return (
    <li className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border p-3 tbl:flex tbl:items-center tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3 tbl:transition-ui tbl:hover:bg-surface-hover">
      <div className="order-first col-span-2 flex min-w-0 flex-col tbl:order-none tbl:col-span-1 tbl:flex-1">
        <span className="sr-only">
          {t("columns.name")}
        </span>
        <Link
          href={ROUTES.centerTeacher(teacher.membershipId)}
          className="break-words rounded-sm text-base font-semibold text-brand focus-ring hover:underline tbl:text-sm tbl:font-medium"
        >
          {teacher.name}
        </Link>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.contact")}
        </span>
        <span className="text-sm break-words text-text-secondary">
          <Ltr>{teacher.phone ? formatPhone(teacher.phone) : (teacher.email ?? "—")}</Ltr>
        </span>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.blocked")}
        </span>
        <span className="text-sm text-text-secondary">
          {teacher.blockCount > 0 ? (
            <Badge variant="warning">
              {t("blockedCount", { count: teacher.blockCount })}
            </Badge>
          ) : (
            "—"
          )}
        </span>
      </div>

      <div className="self-center tbl:w-24 tbl:shrink-0">
        <Badge variant={teacher.active ? "success" : "neutral"}>
          {teacher.active ? tCommon("active") : tCommon("inactive")}
        </Badge>
      </div>

      {/* UI1: a rare verb stays quiet and small, on the card's last line beside the status. */}
      <div className="flex shrink-0 justify-end tbl:w-36">

        {canManage ? (
          teacher.active ? (
            // Deactivating asks first (docs/04 §14.6); activating is one tap.
            <ConfirmAction
              label={tCommon("deactivate")}
              variant="ghost"
              triggerClassName="-me-2 h-11 px-3 text-text-secondary md:h-10"
              title={t("deactivateConfirm.title", { name: teacher.name })}
              description={t("deactivateConfirm.body")}
              action={formAction}
              fields={{ locale, membershipId: teacher.membershipId }}
            />
          ) : (
            <form action={formAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="membershipId" value={teacher.membershipId} />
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
