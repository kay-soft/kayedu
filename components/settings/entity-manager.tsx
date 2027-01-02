"use client";

import { startTransition, useEffect, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Inbox, Pencil, Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  EntityFields,
  type EntityField,
} from "@/components/settings/entity-fields";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  SETTINGS_ACTION_BUTTON,
  SettingsList,
  SettingsListHeader,
  SettingsListRow,
} from "@/components/settings/settings-list";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { cn } from "@/lib/utils";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_ACTION_STATE, type ActionState } from "@/lib/validation/form";
import { EmptyState } from "@/components/shared/empty-state";

export type EntityRecord = {
  id: string;
  active: boolean;
  /** Prefills the edit form, keyed by field name. */
  values: Record<string, string>;
  /** What the row displays; one entry per field, in field order. */
  cells: string[];
  /**
   * `false` hides the Delete control for this record (Y1: an expense category
   * that expenses use can only be deactivated). Absent means deletable; the
   * server action still refuses what it must.
   */
  deletable?: boolean;
  /** AA5 — a control of this record's own, after Edit and Deactivate (a term's "End its classes"). */
  extraAction?: ReactNode;
};

export type EntityAction = (
  state: ActionState,
  formData: FormData,
) => Promise<ActionState>;

type EntityManagerProps = {
  fields: EntityField[];
  records: EntityRecord[];
  createAction: EntityAction;
  updateAction: EntityAction;
  toggleAction: EntityAction;
  deleteAction: EntityAction;
  /** UP1 (D-UP1-4) — the list has an order of its own: Move up and Move down on each active row. */
  moveAction?: EntityAction;
  /**
   * Where the create form lives: an always-open card above the list (the M2
   * default the rooms screen uses), or behind an "Add" button that opens the
   * standard add dialog (docs/04 §5 "Dialog") — a centered card from `sm` up,
   * a full-screen sheet below it.
   */
  addVia?: "card" | "dialog";
  /**
   * Y1: no surrounding cards — the add form, then the list — for a manager
   * that lives inside a dialog (Expenses → Categories), where a card in a
   * card would be wrong (docs/04 §11.15).
   */
  bare?: boolean;
  labels: {
    addTitle: string;
    addDescription: string;
    listTitle: string;
    listDescription: string;
    empty: string;
    /** Replaces the generic "use the form above" hint under the empty state. */
    emptyHint?: string;
    /** Replaces the row's "Edit" — "Rename" where the only field is a name. */
    edit?: string;
  };
};

/**
 * The shared CRUD surface behind every master-data settings screen
 * (rooms, payment methods). One field
 * descriptor list drives the create form, the row display and the edit form,
 * so adding a screen is a page file — not another table implementation.
 *
 * Responsive per docs/04 §6: rows are stacked label/value cards below `md`
 * and a bordered table from `md` up — a primary list is never side-scrolled.
 * Editing expands inline instead of opening a modal, so a phone behaves the
 * same as a desktop.
 */
export function EntityManager({
  fields,
  records,
  createAction,
  updateAction,
  toggleAction,
  deleteAction,
  moveAction,
  addVia = "card",
  bare = false,
  labels,
}: EntityManagerProps) {
  const t = useTranslations("Settings.common");
  const ordered = records.filter((record) => record.active);

  const rows =
    records.length === 0 ? (
      <EmptyState
        compact
        icon={<Inbox />}
        title={labels.empty}
        description={labels.emptyHint ?? t("emptyHint")}
      />
    ) : (
      <SettingsList>
        <SettingsListHeader
          columns={fields.map((field) => ({ key: field.name, label: field.label }))}
          statusLabel={t("status")}
          actionsLabel={t("actions")}
          actionsSize={moveAction ? "wide" : undefined}
        />

        {records.map((record) => (
          <EntityRow
            key={record.id}
            record={record}
            fields={fields}
            updateAction={updateAction}
            toggleAction={toggleAction}
            deleteAction={deleteAction}
            editLabel={labels.edit}
            move={moveAction && record.active ? { action: moveAction, place: ordered.indexOf(record), last: ordered.length - 1 } : undefined}
            wide={moveAction !== undefined}
          />
        ))}
      </SettingsList>
    );

  if (bare) {
    return (
      <div className="flex flex-col gap-6">
        <EntityCreateForm key={`create-${records.length}`} fields={fields} createAction={createAction} />
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-text-primary">{labels.listTitle}</h3>
          <p className="text-xs text-text-muted">{labels.listDescription}</p>
          {rows}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {addVia === "card" ? (
        <Card>
          <CardHeader>
            <CardTitle>{labels.addTitle}</CardTitle>
            <CardDescription>{labels.addDescription}</CardDescription>
          </CardHeader>
          <CardContent>
            <EntityCreateForm
              // A successful create changes the row count, which remounts this
              // form with empty inputs, ready for the next entry. A rejected
              // one leaves the count — and the typed values — alone.
              key={`create-${records.length}`}
              fields={fields}
              createAction={createAction}
            />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{labels.listTitle}</CardTitle>
          <CardDescription>{labels.listDescription}</CardDescription>
          {addVia === "dialog" ? (
            <CardAction>
              <AddEntityDialog
                fields={fields}
                createAction={createAction}
                title={labels.addTitle}
                description={labels.addDescription}
              />
            </CardAction>
          ) : null}
        </CardHeader>
        <CardContent>{rows}</CardContent>
      </Card>
    </div>
  );
}

/**
 * The inline create form (Settings → Rooms keeps it on the page). It submits
 * through `startTransition` with the form's own `FormData` rather than a
 * `<form action>`, which React 19 resets once the action returns — a refused
 * create (a duplicate name) had cleared what was typed (DES, docs/04 §14.7).
 */
function EntityCreateForm({
  fields,
  createAction,
}: {
  fields: EntityField[];
  createAction: EntityAction;
}) {
  const t = useTranslations("Settings.common");
  const tErrors = useTranslations("Settings.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(createAction, IDLE_ACTION_STATE);
  useActionFeedback(state, { success: (status) => (status === "created" ? t("created") : null) });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => formAction(formData));
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <input type="hidden" name="locale" value={locale} />

      <EntityFields
        fields={fields}
        idPrefix="create"
        fieldErrors={state.fieldErrors}
        translateError={tErrors}
      />

      {state.error ? <AnswerMessage answer={state}>{tErrors(state.error, state.errorValues)}</AnswerMessage> : null}
      <SubmitButton className="w-full sm:w-auto sm:self-start">
        <Plus className="size-4" aria-hidden />
        {t("add")}
      </SubmitButton>
    </form>
  );
}

/**
 * The list-first "Add X" dialog (docs/04 §5) on the shared `DialogShell`
 * (DES, docs/04 §14.7): the fixed header, the body, and the footer's Cancel +
 * primary — it had no footer and no Cancel, with a full-width "Add" floating
 * in the body. A fresh instance on every open (`DialogLauncher`); it submits
 * through `startTransition`, so a refused create keeps what was typed, and a
 * successful one closes it and says so.
 */
function AddEntityDialog({
  fields,
  createAction,
  title,
  description,
}: {
  fields: EntityField[];
  createAction: EntityAction;
  title: string;
  description: string;
}) {
  const t = useTranslations("Settings.common");

  return (
    <DialogLauncher
      draft="new-entry"
      button={(openDialog) => (
        <Button className="h-11 px-4" onClick={openDialog}>
          <Plus className="size-4" aria-hidden />
          {t("add")}
        </Button>
      )}
      render={(dialog) => (
        <AddEntityDialogBody
          {...dialog}
          fields={fields}
          createAction={createAction}
          title={title}
          description={description}
        />
      )}
    />
  );
}

function AddEntityDialogBody({
  open,
  onOpenChange,
  fields,
  createAction,
  title,
  description,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fields: EntityField[];
  createAction: EntityAction;
  title: string;
  description: string;
}) {
  const t = useTranslations("Settings.common");
  const tErrors = useTranslations("Settings.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(createAction, IDLE_ACTION_STATE);
  useActionFeedback(state, { success: (status) => (status === "created" ? t("created") : null) });

  useEffect(() => {
    if (state.status === "created") onOpenChange(false);
  }, [state, onOpenChange]);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={title}
      description={description}
      cancelLabel={t("cancel")}
      submitLabel={t("add")}
      submitPending={pending}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => formAction(formData));
        },
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error, state.errorValues)}</AnswerMessage> : null}
        <EntityFields
          fields={fields}
          idPrefix="create"
          fieldErrors={state.fieldErrors}
          translateError={tErrors}
        />
      </div>
    </DialogShell>
  );
}

/** UP1 (D-UP1-4): one step up or down. The two share a cell, so the row keeps its button grid. */
function MoveButtons({ id, name, action, place, last }: { id: string; name: string; action: EntityAction; place: number; last: number }) {
  const t = useTranslations("Settings.common");
  const tErrors = useTranslations("Settings.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(action, IDLE_ACTION_STATE);
  useActionFeedback(state, {
    success: (status) => (status === "moved" ? t("moved", { name }) : null),
    error: (key) => tErrors(key),
  });
  return (
    <form action={formAction} className="flex items-center justify-center gap-1">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={id} />
      {(["up", "down"] as const).map((direction) => {
        const label = t(direction === "up" ? "moveUp" : "moveDown", { name });
        return (
          <Button
            key={direction}
            type="submit"
            name="direction"
            value={direction}
            variant="ghost"
            size="icon"
            disabled={pending || place === (direction === "up" ? 0 : last)}
            aria-label={label}
            title={label}
          >
            {direction === "up" ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />}
          </Button>
        );
      })}
    </form>
  );
}

function EntityRow({
  record,
  fields,
  updateAction,
  toggleAction,
  deleteAction,
  editLabel,
  move,
  wide,
}: {
  record: EntityRecord;
  fields: EntityField[];
  updateAction: EntityAction;
  toggleAction: EntityAction;
  deleteAction: EntityAction;
  editLabel?: string;
  move?: { action: EntityAction; place: number; last: number };
  wide?: boolean;
}) {
  const t = useTranslations("Settings.common");
  const tErrors = useTranslations("Settings.errors");
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [state, formAction] = useGuardedActionState(updateAction, IDLE_ACTION_STATE);
  useActionFeedback(state, { success: () => t("saved") });
  const [deleteState, deleteFormAction] = useGuardedActionState(
    deleteAction,
    IDLE_ACTION_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(deleteState, { success: (status) => tToast(status === "deactivated" ? "deactivatedInstead" : "deleted") });
  const [toggleState, toggleFormAction] = useGuardedActionState(
    toggleAction,
    IDLE_ACTION_STATE,
  );
  useActionFeedback(toggleState, { success: () => tToast("saved") });

  if (editing) {
    return (
      <li className="rounded-xl border border-brand/30 bg-surface-subtle p-3 md:my-2">
        <form action={formAction} className="flex flex-col gap-4" noValidate>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="id" value={record.id} />

          {deleteState.status === "deactivated" ? (
            <FormMessage tone="info" silent>{t("deactivatedInstead")}</FormMessage>
          ) : null}

          <EntityFields
            fields={fields}
            values={record.values}
            idPrefix={`edit-${record.id}`}
            fieldErrors={state.fieldErrors}
            translateError={tErrors}
          />

          {deleteState.error ? (
            <AnswerMessage answer={deleteState}>{tErrors(deleteState.error, deleteState.errorValues)}</AnswerMessage>
          ) : null}
          {state.error ? (
            <AnswerMessage answer={state}>{tErrors(state.error, state.errorValues)}</AnswerMessage>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <SubmitButton className="w-full sm:w-auto">
              {t("save")}
            </SubmitButton>
            <Button
              type="button"
              variant="outline"
              className="h-11 w-full px-4 sm:w-auto"
              onClick={() => {
                setEditing(false);
                setConfirmingDelete(false);
              }}
            >
              {t("cancel")}
            </Button>

            <div className="sm:ms-auto">
              {record.deletable === false ? null : confirmingDelete ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <span className="text-xs text-text-secondary">
                    {t("deleteConfirm")}
                  </span>
                  {/* formAction re-targets this one submit — no nested form. */}
                  <Button
                    type="submit"
                    variant="destructive"
                    formAction={deleteFormAction}
                    formNoValidate
                    className="h-11 w-full px-4 sm:w-auto"
                  >
                    {t("deleteYes")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 w-full px-4 sm:w-auto"
                    onClick={() => setConfirmingDelete(false)}
                  >
                    {t("cancel")}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="destructive"
                  className="h-11 w-full px-4 sm:w-auto"
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 className="size-4" />
                  {t("delete")}
                </Button>
              )}
            </div>
          </div>
        </form>
      </li>
    );
  }

  return (
    <SettingsListRow
      cells={fields.map((field, index) => ({
        key: field.name,
        label: field.label,
        content: (
          <span
            className={cn(
              "break-words text-sm text-text-primary",
              index === 0 && "font-medium",
            )}
            title={record.cells[index] || undefined}
          >
            {record.cells[index] || "—"}
          </span>
        ),
      }))}
      status={
        <Badge variant={record.active ? "success" : "neutral"}>
          {record.active ? t("active") : t("inactive")}
        </Badge>
      }
      actionsSize={wide ? "wide" : undefined}
      actions={
        <>
          {move ? <MoveButtons id={record.id} name={record.cells[0]} {...move} /> : null}
          <Button
            type="button"
            variant="outline"
            className={SETTINGS_ACTION_BUTTON}
            onClick={() => setEditing(true)}
          >
            <Pencil className="size-4" aria-hidden />
            {editLabel ?? t("edit")}
          </Button>

          {/* Deactivating takes the entry out of every picker at once (a
              payment method out of Reception) — it asks first; activating is
              one tap (docs/04 §14.6). An absent field means false, so only
              activating sends `active`. */}
          {record.active ? (
            <ConfirmAction
              label={t("deactivate")}
              variant="outline"
              triggerClassName={SETTINGS_ACTION_BUTTON}
              title={t("deactivateConfirm.title")}
              description={t("deactivateConfirm.body")}
              action={toggleFormAction}
              fields={{ locale, id: record.id }}
            />
          ) : (
            <form action={toggleFormAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="id" value={record.id} />
              <input type="hidden" name="active" value="true" />
              <Button type="submit" variant="outline" className={SETTINGS_ACTION_BUTTON}>
                {t("activate")}
              </Button>
            </form>
          )}
          {record.extraAction}
        </>
      }
      notice={
        toggleState.error ? (
          <AnswerMessage answer={toggleState}>{tErrors(toggleState.error, toggleState.errorValues)}</AnswerMessage>
        ) : null
      }
    />
  );
}
