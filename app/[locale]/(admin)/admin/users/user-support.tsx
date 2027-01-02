"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { Ban, KeyRound, LogOut, MessageCircle, Pencil, PhoneOff, ShieldCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_ADMIN_USER_STATE, type AdminUserActionState } from "@/app/[locale]/(admin)/admin/users/action-state";
import {
  banUserAction,
  letUserAskAgainAction,
  releasePhoneAction,
  signOutUserAction,
  temporaryPasswordAction,
  unbanUserAction,
  updateUserGradeAction,
  updateUserProfileAction,
} from "@/app/[locale]/(admin)/admin/users/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { CopyLinkField } from "@/components/shared/copy-link-field";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FieldError } from "@/components/shared/form-message";
import { StudyPicker } from "@/components/student/study-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PHONE_INPUT_MAX } from "@/lib/phone";
import { BAN_REASON_MAX } from "@/lib/admin-user-filters";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { type StudyPickerData } from "@/lib/student-grade-options";

/**
 * The account-support controls on `/admin/users/[id]` and the watch rows
 * (Y19, D-Y19). Each posts an `actions.ts` Server Action, which re-checks
 * everything in `lib/db/admin-users.ts` — these only make the rules visible.
 */

function useErrorText() {
  const t = useTranslations("AdminUsers.errors");
  return (key: string | undefined) => (key ? (t.has(key) ? t(key) : t("failed")) : undefined);
}

function submitWith(formAction: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  };
}

// ── Ban ────────────────────────────────────────────────────────────────────

/** Ban — opens a dialog that asks for the reason the person will read. */
export function BanUserButton({ userId, name, compact = false }: { userId: string; name: string; compact?: boolean }) {
  const t = useTranslations("AdminUsers.ban");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button
          type="button"
          variant="outline"
          className={
            compact
              ? "h-11 w-full border-danger/30 text-danger-fg hover:bg-danger-bg md:h-10 md:w-auto"
              : "h-11 w-full border-danger/30 text-danger-fg hover:bg-danger-bg sm:w-auto"
          }
          onClick={openDialog}
        >
          <Ban className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <BanDialog {...dialog} userId={userId} name={name} />}
    />
  );
}

type ReasonDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  name: string;
};

function BanDialog(props: ReasonDialogProps) {
  return <ReasonDialog {...props} text="ban" action={banUserAction} done="banned" />;
}

/** Ban, and GO2's "Release this number": what it does, a reason, and a red button. */
function ReasonDialog({
  open,
  onOpenChange,
  userId,
  name,
  text,
  action,
  done,
}: ReasonDialogProps & {
  text: "ban" | "releasePhone";
  action: (state: AdminUserActionState, formData: FormData) => Promise<AdminUserActionState>;
  done: AdminUserActionState["status"];
}) {
  const t = useTranslations(`AdminUsers.${text}`);
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(action, IDLE_ADMIN_USER_STATE);
  const [reason, setReason] = useState("");
  const reasonId = `${text}-reason`;
  useActionFeedback(state, { success: () => t("done", { name }) });
  useEffect(() => {
    if (state.status === done) onOpenChange(false);
  }, [state, done, onOpenChange]);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { name })}
      description={t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={tShared("keep")}
      submitLabel={t("confirm")}
      submitVariant="destructive"
      submitPending={pending}
      submitDisabled={reason.trim().length === 0}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="userId" value={userId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={reasonId}>{t("reason")}</Label>
          <Textarea
            id={reasonId}
            name="reason"
            required
            rows={3}
            maxLength={BAN_REASON_MAX}
            value={reason}
            onChange={(event) => setReason(event.currentTarget.value)}
            aria-describedby={`${reasonId}-hint`}
            aria-invalid={state.fieldErrors?.reason ? true : undefined}
          />
          <p id={`${reasonId}-hint`} className="text-xs text-text-muted">
            {t("reasonHint", { max: BAN_REASON_MAX })}
          </p>
          {state.fieldErrors?.reason ? <FieldError>{errorText(state.fieldErrors.reason)}</FieldError> : null}
        </div>
      </div>
    </DialogShell>
  );
}

/** GO2 (D-GO2): "Release this number" — beside the account's phone, for one that now belongs to someone else. */
export function ReleasePhoneButton({ userId, name }: { userId: string; name: string }) {
  const t = useTranslations("AdminUsers.releasePhone");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-auto min-h-11 w-full px-2 py-1.5 leading-tight whitespace-normal" onClick={openDialog}>
          <PhoneOff className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <ReasonDialog {...dialog} userId={userId} name={name} text="releasePhone" action={releasePhoneAction} done="phoneReleased" />}
    />
  );
}

/** FIX2 (D-FIX2-7): "Let them ask again" — asks first. */
export function LetAskAgainButton({ userId, name }: { userId: string; name: string }) {
  const t = useTranslations("AdminUsers.askAgain");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(letUserAskAgainAction, IDLE_ADMIN_USER_STATE);
  useActionFeedback(state, { success: () => t("done", { name }), error: (key) => errorText(key) ?? null });
  return (
    <ConfirmAction
      label={t("open")}
      icon={<MessageCircle className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-auto min-h-11 w-full px-2 py-1.5 leading-tight whitespace-normal"
      title={t("title", { name })}
      description={t("description")}
      confirmLabel={t("confirm")}
      tone="default"
      action={formAction}
      fields={{ locale, userId }}
      disabled={pending}
    />
  );
}

/** Unban — asks first. */
export function UnbanUserButton({ userId, name }: { userId: string; name: string }) {
  const t = useTranslations("AdminUsers.unban");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(unbanUserAction, IDLE_ADMIN_USER_STATE);
  useActionFeedback(state, { success: () => t("done", { name }), error: (key) => errorText(key) ?? null });
  return (
    <ConfirmAction
      label={t("open")}
      icon={<ShieldCheck className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-auto min-h-11 w-full px-2 py-1.5 leading-tight whitespace-normal"
      title={t("title", { name })}
      description={t("description")}
      confirmLabel={t("confirm")}
      tone="default"
      action={formAction}
      fields={{ locale, userId }}
      disabled={pending}
    />
  );
}

// ── Sign out everywhere ────────────────────────────────────────────────────

export function SignOutEverywhereButton({ userId, name }: { userId: string; name: string }) {
  const t = useTranslations("AdminUsers.signOut");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(signOutUserAction, IDLE_ADMIN_USER_STATE);
  useActionFeedback(state, { success: () => t("done"), error: (key) => errorText(key) ?? null });
  return (
    <ConfirmAction
      label={t("open")}
      icon={<LogOut className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-auto min-h-11 w-full px-2 py-1.5 leading-tight whitespace-normal"
      title={t("title", { name })}
      description={t("description")}
      confirmLabel={t("confirm")}
      tone="default"
      action={formAction}
      fields={{ locale, userId }}
      disabled={pending}
    />
  );
}

// ── Temporary password ─────────────────────────────────────────────────────

/**
 * "Set a temporary password" — asks first; the answer shows the password
 * once, with Copy. Leaving or reloading the page loses it for good.
 */
export function TemporaryPasswordControl({ userId, name }: { userId: string; name: string }) {
  const t = useTranslations("AdminUsers.temporaryPassword");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(temporaryPasswordAction, IDLE_ADMIN_USER_STATE);
  useActionFeedback(state, { error: (key) => errorText(key) ?? null });

  return (
    <div className="flex flex-col gap-3">
      <ConfirmAction
        label={t("open")}
        icon={<KeyRound className="size-4" aria-hidden />}
        variant="outline"
        triggerClassName="h-auto min-h-11 w-full px-2 py-1.5 leading-tight whitespace-normal"
        title={t("title", { name })}
        description={t("description")}
        confirmLabel={t("confirm")}
        tone="default"
        action={formAction}
        fields={{ locale, userId }}
        disabled={pending}
      />
      {state.temporaryPassword ? (
        <div className="rounded-xl border border-warning/30 bg-warning-bg/60 p-4">
          <CopyLinkField
            id="temporary-password"
            href={state.temporaryPassword}
            label={t("label")}
            hint={t("hint")}
            copyLabel={t("copy")}
            copiedLabel={t("copied")}
            failedLabel={t("copyFailed")}
          />
        </div>
      ) : null}
    </div>
  );
}

// ── Edit the account ───────────────────────────────────────────────────────

export function EditUserButton(props: {
  userId: string;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): "" for an account with no Arabic name yet — required before save. */
  firstNameAr: string;
  lastNameAr: string;
  contactPhone: string;
  preferredLocale: "ar" | "en";
}) {
  const t = useTranslations("AdminUsers.edit");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-auto min-h-11 w-full px-2 py-1.5 leading-tight whitespace-normal" onClick={openDialog}>
          <Pencil className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <EditUserDialog {...dialog} {...props} />}
    />
  );
}

function EditUserDialog({
  open,
  onOpenChange,
  userId,
  firstName,
  lastName,
  firstNameAr,
  lastNameAr,
  contactPhone,
  preferredLocale,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  firstName: string;
  lastName: string;
  firstNameAr: string;
  lastNameAr: string;
  contactPhone: string;
  preferredLocale: "ar" | "en";
}) {
  const t = useTranslations("AdminUsers.edit");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(updateUserProfileAction, IDLE_ADMIN_USER_STATE);
  useActionFeedback(state, { success: (status) => (status === "unchanged" ? t("unchanged") : t("saved")) });
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);
  const fieldError = (name: string) => errorText(state.fieldErrors?.[name]);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={t("save")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="userId" value={userId} />
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        {/* Z12 (D-Z12): the account's name in English and in Arabic, both required. */}
        <NamePairFields
          idPrefix="admin-user"
          values={{ firstName, lastName, firstNameAr, lastNameAr }}
          error={(field) => state.fieldErrors?.[field]}
          translateOther={(key) => errorText(key) ?? ""}
        />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="admin-user-contactPhone">{t("contactPhone")}</Label>
          <Input
            id="admin-user-contactPhone"
            name="contactPhone"
            type="tel"
            inputMode="tel"
            dir="ltr"
            maxLength={PHONE_INPUT_MAX}
            defaultValue={contactPhone}
            aria-describedby="admin-user-contactPhone-hint"
            aria-invalid={fieldError("contactPhone") ? true : undefined}
          />
          <p id="admin-user-contactPhone-hint" className="text-xs text-text-muted">
            {t("contactPhoneHint")}
          </p>
          {fieldError("contactPhone") ? <FieldError>{fieldError("contactPhone")}</FieldError> : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="admin-user-locale">{t("language")}</Label>
          <Select id="admin-user-locale" name="preferredLocale" defaultValue={preferredLocale}>
            <option value="en">{t("languages.en")}</option>
            <option value="ar">{t("languages.ar")}</option>
          </Select>
        </div>
      </div>
    </DialogShell>
  );
}

// ── Account grade and education system ─────────────────────────────────────

type StudyProps = { userId: string; gradeId: string; educationSystemId: string; options: StudyPickerData };

export function UserGradeButton(props: StudyProps) {
  const t = useTranslations("AdminUsers.grade");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-auto min-h-11 w-full px-2 py-1.5 leading-tight whitespace-normal" onClick={openDialog}>
          <Pencil className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <UserGradeDialog {...dialog} {...props} />}
    />
  );
}

function UserGradeDialog({
  open,
  onOpenChange,
  userId,
  gradeId,
  educationSystemId,
  options,
}: StudyProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("AdminUsers.grade");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(updateUserGradeAction, IDLE_ADMIN_USER_STATE);
  useActionFeedback(state, { success: () => t("saved") });
  useEffect(() => {
    if (state.status === "gradeSaved") onOpenChange(false);
  }, [state, onOpenChange]);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={t("save")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="userId" value={userId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        {state.blockers && state.blockers.length > 0 ? <GradeBlockers blockers={state.blockers} /> : null}
        {/* AA4: the same two lists the student's own Study details has. */}
        <StudyPicker
          idPrefix="admin-user"
          data={options}
          defaultGradeId={gradeId}
          defaultSystemId={educationSystemId}
          optional
          errors={{
            gradeId: state.fieldErrors?.gradeId ? errorText(state.fieldErrors.gradeId) : undefined,
            educationSystemId: state.fieldErrors?.educationSystemId ? errorText(state.fieldErrors.educationSystemId) : undefined,
          }}
        />
      </div>
    </DialogShell>
  );
}

function GradeBlockers({ blockers }: { blockers: NonNullable<AdminUserActionState["blockers"]> }) {
  return (
    <ul className="flex flex-col gap-1 rounded-xl border border-warning/30 bg-warning-bg/60 p-3 text-sm text-text-secondary">
      {blockers.map((blocker) => (
        <li key={blocker.key} className="flex flex-wrap gap-x-2">
          <span className="font-medium text-text-primary">{blocker.className}</span>
          <span>{blocker.branch}</span>
        </li>
      ))}
    </ul>
  );
}
