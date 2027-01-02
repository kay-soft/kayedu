"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { declineTeacherRequestAction } from "@/app/[locale]/(center)/approvals/request-actions";
import { NewClassDialogContent, type ClassFormDefaults, type ClassRequestPrefill } from "@/app/[locale]/(center)/classes/class-form";
import {
  NewSessionDialogContent,
  type NewSessionClassOption,
  type SessionRequestPrefill,
} from "@/app/[locale]/(center)/sessions/new-session-dialog";
import type { TermOption } from "@/components/center/class-period-fields";
import type { RoomOption } from "@/components/center/room-set-picker";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SystemDefaults } from "@/lib/catalog";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import type { RoomLinkPair } from "@/lib/rooms";
import { IDLE_APPROVALS_STATE } from "@/lib/validation/approvals";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

/** What both approve dialogs share — read once by the page, passed to every card. */
export type ApproveDialogData = {
  catalog: CatalogPickerData;
  systemDefaults: Record<string, SystemDefaults>;
  rooms: RoomOption[];
  roomLinks: RoomLinkPair[];
  terms: TermOption[];
  classes: NewSessionClassOption[];
  defaults: ClassFormDefaults;
  todayIso: string;
  noneLabel: string;
};

type Props =
  | { kind: "class"; prefill: ClassRequestPrefill; data: ApproveDialogData }
  | { kind: "session"; prefill: SessionRequestPrefill; data: ApproveDialogData };

/**
 * Accept / decline one teacher request (Y9, D-Y09). **Approve** opens the New
 * class (or New session) dialog prefilled from the request; staff edit
 * anything and save, which creates it and approves the request in one
 * transaction (a non-member becomes this branch's teacher in it too).
 * **Decline** asks first (docs/04 §14.6); for a teacher who isn't a member it
 * offers "Block requests from this teacher".
 */
export function TeacherRequestActions(props: Props) {
  const t = useTranslations("Approvals");
  const member = props.prefill.teacher.member;
  const [declined, setDeclined] = useState(false);

  if (declined) return <Badge variant="danger">{t("changeRequests.declined")}</Badge>;

  return (
    <div className="grid grid-cols-2 gap-2 lg:w-64">
      <DeclineRequest id={props.prefill.id} member={member} onDeclined={() => setDeclined(true)} />
      <DialogLauncher
        draft={`approve-${props.prefill.id}`}
        button={(openDialog) => (
          <Button type="button" className="h-11 w-full px-4" onClick={openDialog}>
            <Check className="size-4" aria-hidden />
            {t("approve")}
          </Button>
        )}
        render={(dialog) =>
          props.kind === "class" ? (
            <NewClassDialogContent
              {...dialog}
              request={props.prefill}
              teachers={[]}
              catalog={props.data.catalog}
              systemDefaults={props.data.systemDefaults}
              rooms={props.data.rooms}
              roomLinks={props.data.roomLinks}
              terms={props.data.terms}
              noneLabel={props.data.noneLabel}
              defaults={props.data.defaults}
            />
          ) : (
            <NewSessionDialogContent
              {...dialog}
              request={props.prefill}
              classes={props.data.classes}
              teachers={[]}
              catalog={props.data.catalog}
              rooms={props.data.rooms}
              roomLinks={props.data.roomLinks}
              systemDefaults={props.data.systemDefaults}
              todayIso={props.data.todayIso}
              noneLabel={props.data.noneLabel}
            />
          )
        }
      />
    </div>
  );
}

/** Decline with a confirmation (Y9) — shared by the schedule-request cards (Y10). */
export function DeclineRequest({ id, member, onDeclined }: { id: string; member: boolean; onDeclined: () => void }) {
  const t = useTranslations("Approvals");
  const tErrors = useTranslations("Approvals.errors");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useGuardedActionState(declineTeacherRequestAction, IDLE_APPROVALS_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("requestDeclined") });

  // The card shows the outcome until the page refreshes.
  useEffect(() => {
    if (state.status === "declined") onDeclined();
  }, [state.status, onDeclined]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => action(formData));
  }

  return (
    <>
      <Button type="button" variant="outline" className="h-11 w-full px-4" onClick={() => setOpen(true)}>
        <X className="size-4" aria-hidden />
        {t("decline")}
      </Button>
      <DialogShell
        open={open}
        onOpenChange={setOpen}
        size="narrow"
        title={t("declineConfirm.title")}
        description={t("declineConfirm.body")}
        formProps={{ onSubmit }}
        cancelLabel={tCommon("cancel")}
        submitLabel={t("decline")}
        submitPending={pending}
        submitVariant="destructive"
      >
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="id" value={id} />
        <div className="flex flex-col gap-3">
          {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
          {member ? null : (
            <label
              htmlFor={`decline-block-${id}`}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border px-3 py-2 text-sm text-text-primary"
            >
              <Checkbox id={`decline-block-${id}`} name="block" value="on" className="mt-0.5" />
              <span className="flex flex-col">
                <span className="font-medium">{t("teacherRequests.blockLabel")}</span>
                <span className="text-xs text-text-secondary">{t("teacherRequests.blockHint")}</span>
              </span>
            </label>
          )}
        </div>
      </DialogShell>
    </>
  );
}
