"use client";

import { startTransition, useEffect } from "react";
import { RefreshCw, UserCog, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  cancelOwnerChangeAction,
  renewOwnerChangeLinkAction,
  startOwnerChangeAction,
} from "@/app/[locale]/(admin)/admin/organizations/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { CopyLinkField } from "@/components/shared/copy-link-field";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FieldError, FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Radio } from "@/components/ui/radio";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ADMIN_REASON_MAX } from "@/lib/branch-setup";
import { useDraftState, useOnClient } from "@/lib/client/form-draft";
import { OWNER_CHANGE_OUTCOMES, OWNER_CHANGE_ROLES, type OwnerChangeOutcomeKey, type OwnerChangeRole } from "@/lib/owner-change";
import { ROUTES } from "@/lib/routes";
import { useActionFeedback, useDepartingActionState, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";

type Choice = { id: string; name: string };
type FormProps = { organizationId: string; organizationName: string; owners: Choice[]; branches: Choice[] };

/** BUG4 (note 20): "Change Owner", or "Invite the Owner" while the center has none. */
export function ChangeOwnerButton(props: FormProps) {
  const t = useTranslations("AdminOrganizations.owner");
  return (
    <DialogLauncher
      draft={`change-owner-${props.organizationId}`}
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-11 w-full sm:w-auto sm:self-start md:h-10" onClick={openDialog}>
          <UserCog className="size-4" aria-hidden />
          {t(props.owners.length > 0 ? "change" : "invite")}
        </Button>
      )}
      render={(dialog) => <ChangeOwnerDialog {...dialog} {...props} />}
    />
  );
}

function ChangeOwnerDialog({
  open,
  onOpenChange,
  organizationId,
  organizationName,
  owners,
  branches,
}: FormProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("AdminOrganizations.owner");
  const tRoles = useTranslations("Roles");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(startOwnerChangeAction, IDLE_ACTION_STATE);
  useActionFeedback(state, { success: t("started") });
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);

  const [ownerId, setOwnerId] = useDraftState("currentOwner", owners.length === 1 ? owners[0].id : "");
  const [outcome, setOutcome] = useDraftState<OwnerChangeOutcomeKey | "">("outcome-choice", "");
  const [role, setRole] = useDraftState<OwnerChangeRole>("role-choice", "MANAGER");
  const [picked, setPicked] = useDraftState<string[]>("branch-choice", branches.length === 1 ? [branches[0].id] : []);

  const err = (name: string) => (state.fieldErrors?.[name] ? t(`errors.${state.fieldErrors[name]}`) : undefined);
  const owner = owners.find((row) => row.id === ownerId);
  const named = branches.filter((branch) => picked.includes(branch.id)).map((branch) => branch.name);
  const name = owner?.name ?? t("theOwner");

  /** What the tick confirms, in words, once it can be said. */
  const consequence =
    owners.length === 0
      ? t("then.first", { center: organizationName })
      : outcome === "OTHER_ROLE"
        ? named.length > 0
          ? t("then.OTHER_ROLE", { name, role: tRoles(role), branches: new Intl.ListFormat(locale).format(named) })
          : null
        : outcome
          ? t(`then.${outcome}`, { name, center: organizationName })
          : null;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t(owners.length > 0 ? "form.title" : "form.inviteTitle", { center: organizationName })}
      description={t(owners.length > 0 ? "form.description" : "form.inviteDescription")}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => formAction(formData));
        },
      }}
      cancelLabel={t("form.cancel")}
      submitLabel={t("form.submit")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={organizationId} />
      <div className="flex flex-col gap-5">
        {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}

        <Field id="owner-change-email" label={t("form.email")} hint={t("form.emailHint")} error={err("email")}>
          <Input
            id="owner-change-email"
            name="email"
            type="email"
            inputMode="email"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            required
          />
        </Field>

        {owners.length > 1 ? (
          <Field id="owner-change-current" label={t("form.which")} error={err("currentOwnerUserId")}>
            <Select
              id="owner-change-current"
              name="currentOwnerUserId"
              value={ownerId}
              onValueChange={setOwnerId}
              placeholder={t("form.whichPlaceholder")}
              options={owners.map((row) => ({ value: row.id, label: row.name }))}
            />
          </Field>
        ) : owners.length === 1 ? (
          <input type="hidden" name="currentOwnerUserId" value={ownerId} />
        ) : null}

        {owners.length > 0 ? (
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-text-primary">{t("form.outcome", { name })}</legend>
            {OWNER_CHANGE_OUTCOMES.map((value) => (
              <label
                key={value}
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 has-checked:border-brand has-checked:bg-brand/5"
              >
                <Radio
                  name="outcome"
                  value={value}
                  checked={outcome === value}
                  onChange={() => setOutcome(value)}
                  className="mt-0.5 size-4 shrink-0 accent-brand"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm font-medium text-text-primary">{t(`outcomes.${value}.label`)}</span>
                  <span className="text-xs text-text-secondary">{t(`outcomes.${value}.hint`)}</span>
                </span>
              </label>
            ))}
            {err("outcome") ? <FieldError>{err("outcome")}</FieldError> : null}
          </fieldset>
        ) : null}

        {outcome === "OTHER_ROLE" ? (
          <div className="flex flex-col gap-4 rounded-xl border border-border p-3">
            <Field id="owner-change-role" label={t("form.role")} error={err("role")}>
              <Select
                id="owner-change-role"
                name="role"
                value={role}
                onValueChange={(value) => setRole(value as OwnerChangeRole)}
                options={OWNER_CHANGE_ROLES.map((value) => ({ value, label: tRoles(value) }))}
              />
            </Field>
            <fieldset className="flex min-w-0 flex-col">
              <legend className="mb-1 text-sm font-medium text-text-primary">{t("form.branches")}</legend>
              {branches.map((branch) => (
                <div key={branch.id} className="flex min-h-11 items-center gap-3">
                  <Checkbox
                    id={`owner-change-branch-${branch.id}`}
                    name="centerIds"
                    value={branch.id}
                    checked={picked.includes(branch.id)}
                    onCheckedChange={(on) =>
                      setPicked((ids) => (on === true ? [...ids, branch.id] : ids.filter((id) => id !== branch.id)))
                    }
                  />
                  <Label htmlFor={`owner-change-branch-${branch.id}`} className="min-w-0 flex-1 cursor-pointer break-words font-normal">
                    {branch.name}
                  </Label>
                </div>
              ))}
              {err("centerIds") ? <FieldError>{err("centerIds")}</FieldError> : null}
            </fieldset>
          </div>
        ) : null}

        <Field id="owner-change-reason" label={t("form.reason")} hint={t("form.reasonHint")} error={err("reason")}>
          <Textarea id="owner-change-reason" name="reason" rows={3} maxLength={ADMIN_REASON_MAX} required />
        </Field>

        <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle p-3">
          <p className="text-sm break-words text-text-primary">{consequence ?? t("then.choose")}</p>
          <p className="text-sm text-text-secondary">{t("then.until")}</p>
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox id="owner-change-confirm" name="confirm" value="on" aria-describedby={err("confirm") ? "owner-change-confirm-error" : undefined} />
            <Label htmlFor="owner-change-confirm" className="min-w-0 flex-1 cursor-pointer">
              {t("form.confirm")}
            </Label>
          </div>
          {err("confirm") ? <FieldError id="owner-change-confirm-error">{err("confirm")}</FieldError> : null}
        </div>
      </div>
    </DialogShell>
  );
}

/** The change that waits: its link to copy, a new one, and Cancel. */
export function OwnerLink({
  organizationId,
  ownerChangeId,
  token,
  state,
  until,
}: {
  organizationId: string;
  ownerChangeId: string;
  token: string;
  state: "open" | "expired" | "branchClosed";
  /** When the link stops working, already in the reader's words. */
  until: string;
}) {
  const t = useTranslations("AdminOrganizations.owner");
  const locale = useLocale();
  const onClient = useOnClient();
  const say = {
    success: (status: string) => (status === "deleted" ? t("cancelled") : t("renewed")),
    error: (key: string) => t(`errors.${key}`),
  };
  const [, renew, renewing] = useDepartingActionState(renewOwnerChangeLinkAction, IDLE_ACTION_STATE, say);
  const [, cancel, cancelling] = useDepartingActionState(cancelOwnerChangeAction, IDLE_ACTION_STATE, say);
  const fields = { locale, id: organizationId, ownerChangeId };

  return (
    <div className="flex flex-col gap-3">
      {state === "open" ? (
        <CopyLinkField
          id="owner-change-link"
          href={`${onClient ? window.location.origin : ""}/${locale}${ROUTES.invite(token)}`}
          label={t("linkLabel")}
          hint={t("linkHint", { date: until })}
          copyLabel={t("copy")}
          copiedLabel={t("copied")}
          failedLabel={t("copyFailed")}
        />
      ) : (
        <FormMessage tone="info">{t(state === "expired" ? "linkExpiredHint" : "branchClosedHint")}</FormMessage>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <ConfirmAction
          label={t("newLink")}
          icon={<RefreshCw className="size-4" aria-hidden />}
          variant="outline"
          tone="default"
          triggerClassName="h-11 w-full sm:w-auto md:h-10"
          title={t("newLinkTitle")}
          description={t("newLinkDescription")}
          cancelLabel={t("form.cancel")}
          action={renew}
          fields={fields}
          disabled={renewing || cancelling}
        />
        <ConfirmAction
          label={t("cancelChange")}
          icon={<X className="size-4" aria-hidden />}
          variant="destructive"
          triggerClassName="h-11 w-full sm:w-auto md:h-10"
          title={t("cancelTitle")}
          description={t("cancelDescription")}
          action={cancel}
          fields={fields}
          disabled={renewing || cancelling}
        />
      </div>
    </div>
  );
}
