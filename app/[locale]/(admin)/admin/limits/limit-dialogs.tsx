"use client";

import { startTransition, useCallback, useEffect, type FormEvent } from "react";
import { Pencil, RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_LIMIT_STATE, type LimitActionState } from "@/app/[locale]/(admin)/admin/limits/action-state";
import { editLimitAction, resetLimitAction } from "@/app/[locale]/(admin)/admin/limits/actions";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notify } from "@/components/ui/toast";
import { formatNumber } from "@/lib/format";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

/**
 * The limits page's two dialogs (Z11, D-Z11): **Edit** (a whole number inside
 * the limit's range, shown beside the field) and **Reset to default**. Each
 * posts an `actions.ts` Server Action; the writer re-checks the admin, the key
 * and the range.
 */

type Dialog = { open: boolean; onOpenChange: (open: boolean) => void };
type LimitProps = { limitKey: string; label: string; value: number; defaultValue: number };

function useErrorText() {
  const t = useTranslations("AdminLimits.errors");
  return (key: string | null | undefined, values?: Record<string, string>) =>
    key ? (t.has(key) ? t(key, values) : t("failed")) : undefined;
}

function submitWith(formAction: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  };
}

function useCloseOnSuccess(state: LimitActionState, onOpenChange: (open: boolean) => void) {
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);
}

// ── Edit ───────────────────────────────────────────────────────────────────

export function EditLimitButton(props: LimitProps & { min: number; max: number; floor: boolean }) {
  const t = useTranslations("AdminLimits.edit");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-11 w-full sm:w-auto md:h-10" onClick={openDialog} aria-label={t("openFor", { label: props.label })}>
          <Pencil className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <EditLimitDialog {...dialog} {...props} />}
    />
  );
}

function EditLimitDialog({
  open,
  onOpenChange,
  limitKey,
  label,
  value,
  defaultValue,
  min,
  max,
  floor,
}: Dialog & LimitProps & { min: number; max: number; floor: boolean }) {
  const t = useTranslations("AdminLimits.edit");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const n = (count: number) => formatNumber(count, locale);
  const [state, formAction, pending] = useGuardedActionState(editLimitAction, IDLE_LIMIT_STATE);
  useActionFeedback(state, { success: () => (state.status === "unchanged" ? t("unchanged") : t("saved")) });
  useCloseOnSuccess(state, onOpenChange);
  const range = { min: n(min), max: n(max) };

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { label })}
      description={floor ? t("descriptionFloor") : t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={tShared("cancel")}
      submitLabel={t("save")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="key" value={limitKey} />
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error)}</FormMessage> : null}
        <Field
          id="limit-value"
          label={t("value")}
          hint={t("hint", { ...range, default: n(defaultValue) })}
          error={errorText(state.fieldErrors?.value, range)}
        >
          <Input
            id="limit-value"
            name="value"
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            defaultValue={String(value)}
            className="tabular-nums"
          />
        </Field>
      </div>
    </DialogShell>
  );
}

// ── Reset to default ───────────────────────────────────────────────────────

export function ResetLimitButton(props: LimitProps) {
  const t = useTranslations("AdminLimits.reset");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="ghost" className="h-11 w-full sm:w-auto md:h-10" onClick={openDialog} aria-label={t("openFor", { label: props.label })}>
          <RotateCcw className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <ResetLimitDialog {...dialog} {...props} />}
    />
  );
}

function ResetLimitDialog({ open, onOpenChange, limitKey, label, value, defaultValue }: Dialog & LimitProps) {
  const t = useTranslations("AdminLimits.reset");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const n = (count: number) => formatNumber(count, locale);
  // CP-B: the Reset button — and this dialog with it — leaves the page in the
  // same render that brings the result (the limit is back at its default), so
  // an effect on `state` never runs; the toast is raised as the action returns.
  const done = t("done");
  const resetAndSay = useCallback(
    async (previous: LimitActionState, formData: FormData) => {
      const next = await resetLimitAction(previous, formData);
      if (next.status) notify("success", done);
      return next;
    },
    [done],
  );
  const [state, formAction, pending] = useGuardedActionState(resetAndSay, IDLE_LIMIT_STATE);
  useCloseOnSuccess(state, onOpenChange);
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { label })}
      description={t("description", { value: n(value), default: n(defaultValue) })}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={tShared("keep")}
      submitLabel={t("confirm")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="key" value={limitKey} />
      {state.error ? <FormMessage>{errorText(state.error)}</FormMessage> : null}
    </DialogShell>
  );
}
