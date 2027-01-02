"use client";

import { useCallback, useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  approveBringRequestAction,
  approveCancelRequestAction,
  approveEndClassRequestAction,
  approveRescheduleRequestAction,
} from "@/app/[locale]/(center)/approvals/request-actions";
import { DeclineRequest } from "@/app/[locale]/(center)/approvals/teacher-request-actions";
import { RescheduleDialog } from "@/app/[locale]/(center)/sessions/[id]/session-lifecycle-actions";
import type { RoomOption } from "@/components/center/room-set-picker";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { RoomLinkPair } from "@/lib/rooms";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_APPROVALS_STATE } from "@/lib/validation/approvals";

export type ScheduleApproveProps =
  | {
      kind: "reschedule";
      id: string;
      sessionId: string;
      teacherId: string;
      classGroupId: string | null;
      /** The teacher's proposal — the dialog opens on it; staff may change it. */
      proposed: { date: string; startTime: string; endTime: string };
      roomSet: { rooms: RoomOption[]; roomLinks: RoomLinkPair[]; roomId: string; extraRoomIds: string[]; noneLabel: string };
      /** "Physics · Secondary 3 — Sun 7 Dec · 16:00–17:30" */
      context: string;
    }
  | { kind: "cancel"; id: string; context: string }
  | { kind: "endClass"; id: string; context: string; lastDate: string };

/**
 * Approve / Decline on one teacher schedule request (Y10, D-Y10; docs/04
 * §11.3). **Reschedule** opens the staff Reschedule dialog on the teacher's
 * proposed date and time (approve with edits — date, times and rooms, with
 * the live conflict notice); **Cancel** and **End class** approve as asked
 * after a confirmation (§14.6). **Decline** is the teacher requests' own
 * (a member is never blocked). The server re-checks everything.
 */
export function ScheduleRequestCardActions(props: ScheduleApproveProps) {
  const t = useTranslations("Approvals");
  const [done, setDone] = useState<"approved" | "declined" | null>(null);
  const onDeclined = useCallback(() => setDone("declined"), []);
  const onApproved = useCallback(() => setDone("approved"), []);

  if (done === "declined") return <Badge variant="danger">{t("changeRequests.declined")}</Badge>;
  if (done === "approved") return <Badge variant="success">{t("scheduleRequests.approved")}</Badge>;

  return (
    <div className="grid grid-cols-2 gap-2 lg:w-64">
      <DeclineRequest id={props.id} member onDeclined={onDeclined} />
      {props.kind === "reschedule" ? (
        <ApproveReschedule {...props} />
      ) : (
        <ApproveAsAsked {...props} onApproved={onApproved} />
      )}
    </div>
  );
}

/**
 * Allow / Decline on "Bring my own students" (ADD6, D-ADD6-2). The confirmation
 * says what the branch will not get; the teacher is allowed once, not for each
 * student.
 */
export function BringRequestCardActions({ id, teacher }: { id: string; teacher: string }) {
  const t = useTranslations("Approvals");
  const tErrors = useTranslations("Approvals.errors");
  const locale = useLocale();
  const [declined, setDeclined] = useState(false);
  const onDeclined = useCallback(() => setDeclined(true), []);
  const [state, allow] = useGuardedActionState(approveBringRequestAction, IDLE_APPROVALS_STATE);
  useActionFeedback(state, { success: () => t("privateStudents.allowed", { teacher }) });

  if (declined) return <Badge variant="danger">{t("changeRequests.declined")}</Badge>;
  if (state.status === "approved") return <Badge variant="success">{t("privateStudents.allowedBadge")}</Badge>;

  return (
    <div className="flex flex-col gap-2 lg:w-64">
      <div className="grid grid-cols-2 gap-2">
        <DeclineRequest id={id} member onDeclined={onDeclined} />
        <ConfirmAction
          label={t("privateStudents.allow")}
          icon={<Check className="size-4" aria-hidden />}
          variant="default"
          tone="default"
          triggerClassName="h-11 w-full px-4"
          title={t("privateStudents.confirmTitle", { teacher })}
          description={t("privateStudents.confirmBody")}
          confirmLabel={t("privateStudents.allow")}
          action={allow}
          fields={{ locale, id }}
        />
      </div>
      {state.error ? (
        <AnswerMessage answer={state} className="text-xs">{tErrors.has(state.error) ? tErrors(state.error) : tErrors("failed")}</AnswerMessage>
      ) : null}
    </div>
  );
}

function ApproveReschedule(props: Extract<ScheduleApproveProps, { kind: "reschedule" }>) {
  const t = useTranslations("Approvals");
  const [open, setOpen] = useState(false);
  const [generation, setGeneration] = useState(0);
  return (
    <>
      <Button
        type="button"
        className="h-11 w-full px-4"
        onClick={() => {
          setGeneration((current) => current + 1);
          setOpen(true);
        }}
      >
        <Check className="size-4" aria-hidden />
        {t("approve")}
      </Button>
      {generation > 0 ? (
        <RescheduleDialog
          key={generation}
          open={open}
          onOpenChange={setOpen}
          sessionId={props.sessionId}
          date={props.proposed.date}
          startTime={props.proposed.startTime}
          endTime={props.proposed.endTime}
          roomSet={props.roomSet}
          teacherId={props.teacherId}
          classGroupId={props.classGroupId}
          request={{
            id: props.id,
            action: approveRescheduleRequestAction,
            title: t("scheduleRequests.rescheduleDialogTitle"),
            description: t("scheduleRequests.rescheduleDialogBody", { session: props.context }),
            submitLabel: t("scheduleRequests.rescheduleSubmit"),
          }}
        />
      ) : null}
    </>
  );
}

function ApproveAsAsked(
  props: Exclude<ScheduleApproveProps, { kind: "reschedule" }> & { onApproved: () => void },
) {
  const t = useTranslations("Approvals");
  const tErrors = useTranslations("Approvals.errors");
  const locale = useLocale();
  const [state, approve] = useGuardedActionState(
    props.kind === "cancel" ? approveCancelRequestAction : approveEndClassRequestAction,
    IDLE_APPROVALS_STATE,
  );
  useActionFeedback(state, {
    success: (_status, result) => {
      if (props.kind === "cancel") return t("scheduleRequests.cancelDone");
      const report = result.classReport;
      if (!report) return t("scheduleRequests.endDone", { deleted: 0, kept: 0 });
      return report.outcome === "deactivated"
        ? t("scheduleRequests.endDeactivated", { deleted: report.deleted, cancelled: report.cancelled })
        : t("scheduleRequests.endDone", { deleted: report.deleted, kept: report.kept });
    },
  });
  const { onApproved } = props;
  // The card shows the outcome until the page refreshes.
  useEffect(() => {
    if (state.status === "approved") onApproved();
  }, [state.status, onApproved]);

  return (
    <div className="flex flex-col gap-2">
      <ConfirmAction
        label={t("approve")}
        icon={<Check className="size-4" aria-hidden />}
        variant="default"
        tone="default"
        triggerClassName="h-11 w-full px-4"
        title={props.kind === "cancel" ? t("scheduleRequests.cancelConfirmTitle") : t("scheduleRequests.endConfirmTitle")}
        description={
          props.kind === "cancel"
            ? t("scheduleRequests.cancelConfirmBody", { session: props.context })
            : t("scheduleRequests.endConfirmBody", { klass: props.context, date: props.lastDate })
        }
        confirmLabel={props.kind === "cancel" ? t("scheduleRequests.cancelSubmit") : t("scheduleRequests.endSubmit")}
        action={approve}
        fields={{ locale, id: props.id }}
      />
      {state.error ? (
        <AnswerMessage answer={state} className="text-xs">
          {tErrors.has(state.error) ? tErrors(state.error) : tErrors("failed")}
        </AnswerMessage>
      ) : null}
    </div>
  );
}
