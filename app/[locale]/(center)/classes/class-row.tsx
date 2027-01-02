"use client";

import { useLocale, useTranslations } from "next-intl";

import { setClassActiveAction } from "@/app/[locale]/(center)/classes/actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { SessionSyncNotice, useSessionSyncWords } from "@/components/center/session-sync-notice";
import {
  SlotConflictNotice,
  useSlotConflicts,
} from "@/components/center/slot-conflict-notice";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { isOverRoomCapacity } from "@/lib/rooms";
import { cn } from "@/lib/utils";
import { IDLE_CLASS_STATE } from "@/lib/validation/classes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

export type ClassRowData = {
  classGroupId: string;
  teacherName: string;
  subjectName: string | null;
  gradeName: string | null;
  /** AA4 — the same grade and subject in two systems are two classes. */
  systemName: string | null;
  roomName: string | null;
  price: number;
  /** R3 — the room set's summed capacity; 0 = no seat limit. */
  seats: number;
  enrolledCount: number;
  scheduleCount: number;
  /** R4 — the class's period, already formatted (lib/format.ts). */
  period: string;
  /** R4 — how many sessions the class has (cancelled ones aside). */
  sessionCount: number;
  active: boolean;
};

/** Errors the conflict notice already explains — never shown twice. */
const CONFLICT_ERRORS = new Set(["scheduleConflict", "conflictsNeedConfirmation"]);

/** One class. Stacked card below `md`, table row from `md` up (docs/04 §6). */
export function ClassRow({
  classGroup,
  canManage,
}: {
  classGroup: ClassRowData;
  canManage: boolean;
}) {
  const t = useTranslations("Classes");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("Classes.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(
    setClassActiveAction,
    IDLE_CLASS_STATE,
  );
  const syncWords = useSessionSyncWords();
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: (_status, answer) => syncWords(answer.sessions) ?? tToast("saved") });
  // R4: reactivating regenerates the period's sessions — a refusal over a
  // double-booking comes back with the full list, confirmed here at once.
  const conflicts = useSlotConflicts(null, state.error ? state : undefined);

  const subjectGrade = [classGroup.subjectName, classGroup.gradeName, classGroup.systemName]
    .filter(Boolean)
    .join(" · ");

  const hiddenFields = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={classGroup.classGroupId} />
      {classGroup.active ? null : <input type="hidden" name="active" value="true" />}
    </>
  );

  return (
    <li className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border p-3 tbl:flex tbl:flex-wrap tbl:items-center tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3 tbl:transition-ui tbl:hover:bg-surface-hover">
      <div className="col-span-2 flex min-w-0 flex-col tbl:col-span-1 tbl:flex-[2]">
        <span className="sr-only">
          {t("columns.subject")}
        </span>
        <Link
          href={ROUTES.centerClass(classGroup.classGroupId)}
          className="break-words rounded-sm text-sm font-medium text-brand focus-ring hover:underline"
        >
          {subjectGrade || t("columns.untitled")}
        </Link>
        <span className="text-xs text-text-secondary">
          {t("period.summary", { period: classGroup.period, count: classGroup.sessionCount })}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.teacher")}
        </span>
        <span className="line-clamp-2 text-sm break-words text-text-secondary" dir="auto">
          {classGroup.teacherName}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.room")}
        </span>
        <span className="line-clamp-2 text-sm break-words text-text-secondary">
          {classGroup.roomName ?? "—"}
        </span>
      </div>

      <div className="flex flex-col tbl:w-24 tbl:shrink-0 tbl:text-end">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.price")}
        </span>
        <span className="text-sm whitespace-nowrap tabular-nums text-text-secondary">
          {formatMoney(classGroup.price, locale)}
        </span>
      </div>

      <div className="flex flex-col tbl:w-20 tbl:shrink-0 tbl:text-end">
        <span className="text-xs text-text-secondary tbl:sr-only">
          {t("columns.enrolled")}
        </span>
        <span
          className={cn(
            "text-sm whitespace-nowrap tabular-nums",
            // Y6: above what the room holds — allowed, flagged amber (text too).
            isOverRoomCapacity(classGroup.enrolledCount, classGroup.seats)
              ? "font-medium text-warning-fg"
              : "text-text-secondary",
          )}
        >
          {formatNumber(classGroup.enrolledCount, locale)}
          {classGroup.seats > 0
            ? ` / ${formatNumber(classGroup.seats, locale)}`
            : ""}
          {isOverRoomCapacity(classGroup.enrolledCount, classGroup.seats) ? (
            <span className="sr-only"> {t("fields.overRoomShort")}</span>
          ) : null}
        </span>
      </div>

      <div className="self-center tbl:w-24 tbl:shrink-0">
        <Badge variant={classGroup.active ? "success" : "neutral"}>
          {classGroup.active ? tCommon("active") : tCommon("inactive")}
        </Badge>
      </div>

      {/* UI1: a rare verb stays quiet and small, on the card's last line beside the status. */}
      <div className="flex shrink-0 justify-end tbl:w-32">
        {canManage ? (
          classGroup.active ? (
            // SYS: deactivating removes or cancels the class's upcoming
            // sessions, so it asks first (activating needs no confirmation) —
            // in the shared confirmation since DES (docs/04 §14.6).
            <ConfirmAction
              label={tCommon("deactivate")}
              variant="ghost"
              triggerClassName="-me-2 h-11 px-3 text-text-secondary md:h-10"
              title={t("deactivateConfirmTitle", { name: subjectGrade || t("columns.untitled") })}
              description={t("deactivateConfirm")}
              action={formAction}
              fields={{ locale, id: classGroup.classGroupId }}
            />
          ) : (
            <form action={formAction}>
              {hiddenFields}
              <Button type="submit" variant="ghost" className="-me-2 h-11 px-3 md:h-10">
                {tCommon("activate")}
              </Button>
            </form>
          )
        ) : null}
      </div>

      {conflicts.conflicts.length > 0 ? (
        <form action={formAction} className="col-span-2 flex flex-col gap-2 tbl:w-full tbl:basis-full">
          {hiddenFields}
          <SlotConflictNotice
            idPrefix={`class-row-${classGroup.classGroupId}`}
            conflicts={conflicts.conflicts}
            confirmed={conflicts.confirmed}
            onConfirmedChange={conflicts.setConfirmed}
          />
          <SubmitButton className="w-full sm:w-auto sm:self-end" disabled={conflicts.blocked}>
            {t("activateAnyway")}
          </SubmitButton>
        </form>
      ) : null}

      {state.error && !CONFLICT_ERRORS.has(state.error) ? (
        <div className="col-span-2 tbl:w-full tbl:basis-full">
          <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage>
        </div>
      ) : null}
      {state.status === "saved" && state.sessions && (state.sessions.kept > 0 || state.sessions.priceKept) ? (
        <div className="col-span-2 tbl:w-full tbl:basis-full">
          <SessionSyncNotice sessions={state.sessions} />
        </div>
      ) : null}
    </li>
  );
}
