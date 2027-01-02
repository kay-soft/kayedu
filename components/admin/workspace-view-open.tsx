"use client";

import { startTransition, useState, type FormEvent } from "react";
import { Eye } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_ADMIN_ACTION_STATE } from "@/app/[locale]/(admin)/admin/centers/action-state";
import { startWorkspaceViewAction } from "@/app/[locale]/(admin)/admin/workspaces/actions";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FieldError } from "@/components/shared/form-message";
import { WorkspaceDot } from "@/components/shared/workspace-dot";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatNumber } from "@/lib/format";
import { SUPPORT_REASON_MAX, SUPPORT_SESSION_MINUTES } from "@/lib/support-mode";
import { useGuardedActionState } from "@/lib/ui/action-feedback";

export type TeacherWorkspaceItem = {
  id: string;
  name: string;
  color: string | null;
  archived: boolean;
  activeClasses: number;
  students: number;
};

/**
 * A teacher's PERSONAL workspaces on KayEdu's Teachers page and user page
 * (AA10, T37, D-AA10-10; docs/04 §11.64) — each with its colour, its counts,
 * and **Open**, which asks for the reason and starts a read-only view (a
 * support session for the workspace). Reached only through a teacher: no
 * centre list ever shows a workspace (rule 13).
 */
export function TeacherWorkspacesList({ workspaces }: { workspaces: TeacherWorkspaceItem[] }) {
  const t = useTranslations("AdminWorkspaces");
  const locale = useLocale();
  if (workspaces.length === 0) return <p className="text-sm text-text-muted">{t("none")}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {workspaces.map((workspace) => (
        <li key={workspace.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-text-primary">
              <WorkspaceDot color={workspace.color} />
              <span className="min-w-0 break-words">{workspace.name}</span>
              {workspace.archived ? <Badge variant="neutral">{t("archived")}</Badge> : null}
            </span>
            <span className="text-xs text-text-secondary">
              {t("counts", {
                classes: workspace.activeClasses,
                classesFormatted: formatNumber(workspace.activeClasses, locale),
                students: workspace.students,
                studentsFormatted: formatNumber(workspace.students, locale),
              })}
            </span>
          </div>
          <WorkspaceViewOpenButton workspaceId={workspace.id} workspaceName={workspace.name} />
        </li>
      ))}
    </ul>
  );
}

export function WorkspaceViewOpenButton({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const t = useTranslations("AdminWorkspaces.open");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-11 w-full sm:w-fit md:h-10" onClick={openDialog}>
          <Eye className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <WorkspaceViewOpenDialog {...dialog} workspaceId={workspaceId} workspaceName={workspaceName} />}
    />
  );
}

function WorkspaceViewOpenDialog({
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName: string;
}) {
  const t = useTranslations("AdminWorkspaces.open");
  const tErrors = useTranslations("AdminWorkspaces.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(startWorkspaceViewAction, IDLE_ADMIN_ACTION_STATE);
  const [reason, setReason] = useState("");
  const errorText = (key: string) => (tErrors.has(key) ? tErrors(key) : tErrors("generic"));
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  };
  const reasonId = `workspace-view-reason-${workspaceId}`;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { workspace: workspaceName })}
      description={t("description", { minutes: SUPPORT_SESSION_MINUTES })}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={t("confirm")}
      submitPending={pending}
      submitDisabled={reason.trim().length === 0}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={workspaceId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-text-secondary">
          <li>{t("rules.readOnly")}</li>
          <li>{t("rules.notTold")}</li>
          <li>{t("rules.audit")}</li>
          <li>{t("rules.ends", { minutes: SUPPORT_SESSION_MINUTES })}</li>
        </ul>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={reasonId}>{t("reason")}</Label>
          <Textarea
            id={reasonId}
            name="reason"
            required
            rows={3}
            maxLength={SUPPORT_REASON_MAX}
            value={reason}
            onChange={(event) => setReason(event.currentTarget.value)}
            aria-describedby={`${reasonId}-hint`}
            aria-invalid={state.fieldErrors?.reason ? true : undefined}
          />
          <p id={`${reasonId}-hint`} className="text-xs text-text-muted">
            {t("reasonHint", { max: SUPPORT_REASON_MAX })}
          </p>
          {state.fieldErrors?.reason ? <FieldError>{errorText(state.fieldErrors.reason)}</FieldError> : null}
        </div>
      </div>
    </DialogShell>
  );
}
