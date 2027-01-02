"use client";

import { startTransition, type FormEvent } from "react";
import { Layers, Pencil, Plus, UserRound } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  createWorkspaceClassAction,
  updateWorkspaceClassAction,
} from "@/app/[locale]/(teacher)/teacher/workspaces/actions";
import { CatalogPickerFields } from "@/components/center/catalog-picker-fields";
import { ClassPeriodFields } from "@/components/center/class-period-fields";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SlotConflictNotice } from "@/components/shared/slot-conflicts";
import { OwnScheduleNotice } from "@/components/shared/own-schedule-notice";
import { SlotQuestionField } from "@/components/shared/slot-question";
import { useWorkspaceSlot } from "@/components/teacher/workspaces/use-workspace-slot";
import { OWN_OVERLAP_ERROR } from "@/lib/validation/own-schedule";
import { WeeklyScheduleRows } from "@/components/center/weekly-schedule-rows";
import { useWorkspaceMessage } from "@/components/teacher/workspaces/use-workspace-message";
import { DialogLauncher, DialogSections, DialogShell, FormSection } from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import type { WeeklySlotRow } from "@/lib/scheduling";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_WORKSPACE_STATE } from "@/lib/validation/workspaces";
import { useDraftState } from "@/lib/client/form-draft";

/**
 * The workspace's New class / Edit class dialog (W8a, D-W38, docs/04
 * §11.37) — the branch class dialog's own sections and fields
 * (`CatalogPickerFields`, `ClassPeriodFields`, `WeeklyScheduleRows`, the
 * conflict notice), minus what a workspace never sets: the teacher (always
 * the owner, shown as a note), the rooms (one hidden room), the cut (forced
 * to 0, shown as a note), single-session booking and terms. The server
 * forces each of them whatever is posted.
 */

export type WorkspaceClassDefaults = {
  classId: string;
  educationSystemId: string;
  gradeId: string;
  subjectId: string;
  /** "123.00" — EGP as typed. */
  price: string;
  lateThresholdMinutes: string;
  startDate: string;
  endDate: string;
};

type Props = {
  workspaceId: string;
  catalog: CatalogPickerData;
  noneLabel: string;
  /** AA4 (T35) — the teacher's default subject, pre-selected on a new class. */
  defaultSubjectId?: string | null;
  /** Present → Edit; absent → New. */
  defaults?: WorkspaceClassDefaults;
};

export function WorkspaceClassButton(props: Props) {
  const t = useTranslations("Workspaces.classes");
  const editing = Boolean(props.defaults);
  return (
    <DialogLauncher
      draft={editing ? "edit-class" : "new-class"}
      button={(open) => (
        <Button type="button" variant={editing ? "outline" : "default"} onClick={open} className="h-11 w-full px-4 sm:w-fit">
          {editing ? <Pencil className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          {editing ? t("edit") : t("new")}
        </Button>
      )}
      render={(dialog) => <WorkspaceClassDialog {...dialog} {...props} />}
    />
  );
}

function WorkspaceClassDialog({
  open,
  onOpenChange,
  workspaceId,
  catalog,
  noneLabel,
  defaultSubjectId,
  defaults,
}: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("Workspaces.classes");
  const tFields = useTranslations("Classes.fields");
  const tSections = useTranslations("Classes.sections");
  const tSync = useTranslations("Classes.sessionsSync");
  const message = useWorkspaceMessage();
  const locale = useLocale();
  const editing = Boolean(defaults);
  const [state, dispatch, pending] = useGuardedActionState(
    editing ? updateWorkspaceClassAction : createWorkspaceClassAction,
    IDLE_WORKSPACE_STATE,
  );
  const [period, setPeriod] = useDraftState("when", { startDate: defaults?.startDate ?? "", endDate: defaults?.endDate ?? "" });
  const [slots, setSlots] = useDraftState<WeeklySlotRow[]>("slots", [{ dayOfWeek: 6, startTime: "", endTime: "" }]);
  // BUG2 (note 4): the clashes and (AA10, T32) the teacher's own sessions
  // elsewhere, for the period and times the form shows now.
  const { answer, question, conflicts, own } = useWorkspaceSlot(
    state,
    workspaceId,
    defaults ? { kind: "class", classGroupId: defaults.classId, ...period } : { kind: "newClass", slots, ...period },
  );
  const [price, setPrice] = useDraftState("price", defaults?.price ?? "0.00");
  const errors = answer.fieldErrors ?? {};

  useActionFeedback(state, {
    success: (status, current) => {
      if (status !== "created" && status !== "saved") return null;
      onOpenChange(false);
      const created = current.sessions?.created ?? 0;
      return created > 0 ? tSync("created", { count: created }) : status === "created" ? t("created") : t("saved");
    },
  });

  // Keep everything typed after a refusal: submit through a transition, not
  // a `<form action>` that React would reset.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    if (conflicts.confirmed) formData.set("confirmConflicts", "on");
    own.apply(formData);
    startTransition(() => dispatch(formData));
  }

  const showBanner =
    answer.error && answer.error !== "conflictsNeedConfirmation" && answer.error !== "scheduleConflict" && answer.error !== OWN_OVERLAP_ERROR;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? t("editTitle") : t("newTitle")}
      description={editing ? t("editDescription") : t("newDescription")}
      cancelLabel={t("cancel")}
      submitLabel={editing ? t("save") : t("create")}
      submitPending={pending}
      submitDisabled={conflicts.blocked || own.blocked}
      formProps={{ onSubmit: submit, noValidate: true }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      {defaults ? <input type="hidden" name="classId" value={defaults.classId} /> : null}
      <SlotQuestionField question={question} />

      <div className="flex flex-col gap-3">
        {showBanner ? <AnswerMessage answer={answer}>{message(answer.error)}</AnswerMessage> : null}

        {/* Y4 (docs/04 §15): one "Basics" card of five fields (the price and the late
            threshold joined it — each had a card of its own), the period card, the
            weekly rows; the two notes are plain lines, not cards. */}
        <DialogSections>
          <FormSection title={tSections("basics")} icon={<Layers className="size-4" aria-hidden />}>
            <FieldGrid cols={3}>
              <CatalogPickerFields
                idPrefix="ws-class"
                data={catalog}
                noneLabel={noneLabel}
                defaultValues={defaults}
                preferredSubjectId={editing ? null : defaultSubjectId}
                errors={{
                  educationSystemId: message(errors.educationSystemId),
                  gradeId: message(errors.gradeId),
                  subjectId: message(errors.subjectId),
                }}
              />
              <Field id="ws-class-price" label={tFields("price")} error={message(errors.price)}>
                <MoneyInput
                  id="ws-class-price"
                  name="price"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  aria-invalid={errors.price ? true : undefined}
                />
              </Field>
              <Field
                id="ws-class-late"
                label={tFields("lateThreshold")}
                hint={tFields("lateThresholdHint")}
                error={message(errors.lateThresholdMinutes)}
                className="@lg:col-span-2"
              >
                <Input
                  id="ws-class-late"
                  name="lateThresholdMinutes"
                  type="number"
                  dir="ltr"
                  inputMode="numeric"
                  min={0}
                  max={240}
                  defaultValue={defaults?.lateThresholdMinutes ?? "10"}
                />
              </Field>
            </FieldGrid>
          </FormSection>

          <ClassPeriodFields
            idPrefix="ws-class"
            terms={[]}
            withTerms={false}
            defaultValue={{ startDate: defaults?.startDate ?? "", endDate: defaults?.endDate ?? "" }}
            startError={message(errors.startDate)}
            endError={message(errors.endDate)}
            onChange={({ startDate, endDate }) => setPeriod({ startDate, endDate })}
          />

          {editing ? null : (
            <FormSection title={tSections("schedule")} description={t("scheduleHint")}>
              <WeeklyScheduleRows idPrefix="ws-class-slots" error={message(errors.slots)} value={slots} onChange={setSlots} />
            </FormSection>
          )}
        </DialogSections>

        <p className="flex items-start gap-2 text-xs text-text-secondary">
          <UserRound className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
          <span>
            {t("teacherNote")} {t("cutNote")}
          </span>
        </p>

        <SlotConflictNotice
          workspaceId={workspaceId}
          idPrefix="ws-class"
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
        <OwnScheduleNotice
          idPrefix="ws-class"
          overlaps={own.overlaps}
          total={own.total}
          confirmed={own.confirmed}
          onConfirmedChange={own.setConfirmed}
        />
      </div>
    </DialogShell>
  );
}
