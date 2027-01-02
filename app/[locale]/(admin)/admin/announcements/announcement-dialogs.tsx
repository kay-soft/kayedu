"use client";

import { startTransition, useEffect, type FormEvent } from "react";
import { EyeOff, Megaphone } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_ANNOUNCEMENT_STATE, type AnnouncementActionState } from "@/app/[locale]/(admin)/admin/announcements/action-state";
import { publishAnnouncementAction, unpublishAnnouncementAction } from "@/app/[locale]/(admin)/admin/announcements/actions";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_LIMITS } from "@/lib/announcements";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useDraftState } from "@/lib/client/form-draft";

/**
 * The announcement page's two dialogs (Y22, D-Y22): **New announcement**
 * (audience, then the English and the Arabic text — one language or both)
 * and **Unpublish**. Each posts an `actions.ts` Server Action, which
 * re-checks everything in `lib/db/announcements.ts`.
 */

type Dialog = { open: boolean; onOpenChange: (open: boolean) => void };
export type OrganizationOption = { id: string; label: string };

function useErrorText() {
  const t = useTranslations("AdminAnnouncements.errors");
  return (key: string | null | undefined) => (key ? (t.has(key) ? t(key) : t("failed")) : undefined);
}

function submitWith(formAction: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  };
}

function useCloseOnSuccess(state: AnnouncementActionState, onOpenChange: (open: boolean) => void) {
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);
}

// ── New announcement ───────────────────────────────────────────────────────

export function NewAnnouncementButton({ organizations }: { organizations: readonly OrganizationOption[] }) {
  const t = useTranslations("AdminAnnouncements.form");
  return (
    <DialogLauncher
      draft="new-announcement"
      button={(openDialog) => (
        <Button type="button" className="h-11 w-full sm:w-auto" onClick={openDialog}>
          <Megaphone className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <NewAnnouncementDialog {...dialog} organizations={organizations} />}
    />
  );
}

function NewAnnouncementDialog({ open, onOpenChange, organizations }: Dialog & { organizations: readonly OrganizationOption[] }) {
  const t = useTranslations("AdminAnnouncements.form");
  const tAudience = useTranslations("AdminAnnouncements.audiences");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(publishAnnouncementAction, IDLE_ANNOUNCEMENT_STATE);
  const [audience, setAudience] = useDraftState<string>("audience", "EVERYONE");
  useActionFeedback(state, { success: () => t("published") });
  useCloseOnSuccess(state, onOpenChange);
  const err = (key: string) => errorText(state.fieldErrors?.[key]);

  const language = (lang: "Ar" | "En") => (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 text-sm font-semibold text-text-primary">{t(`language${lang}`)}</legend>
      <Field id={`announcement-title-${lang}`} label={t("title")} optional error={err(`title${lang}`)}>
        <Input
          id={`announcement-title-${lang}`}
          name={`title${lang}`}
          lang={lang === "Ar" ? "ar" : "en"}
          dir={lang === "Ar" ? "rtl" : "ltr"}
          maxLength={ANNOUNCEMENT_LIMITS.titleMax}
          autoComplete="off"
        />
      </Field>
      <Field
        id={`announcement-body-${lang}`}
        label={t("body")}
        optional
        hint={t("bodyHint", { max: ANNOUNCEMENT_LIMITS.bodyMax })}
        error={err(`body${lang}`)}
      >
        <Textarea
          id={`announcement-body-${lang}`}
          name={`body${lang}`}
          lang={lang === "Ar" ? "ar" : "en"}
          dir={lang === "Ar" ? "rtl" : "ltr"}
          rows={5}
          maxLength={ANNOUNCEMENT_LIMITS.bodyMax}
        />
      </Field>
    </fieldset>
  );

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("dialogTitle")}
      description={t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={tShared("cancel")}
      submitLabel={t("publish")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="announcement-audience" label={t("audience")} hint={t(`audienceHint.${audience}`)} error={err("audience")}>
            <Select id="announcement-audience" name="audience" value={audience} onValueChange={setAudience}>
              {ANNOUNCEMENT_AUDIENCES.map((value) => (
                <option key={value} value={value}>
                  {tAudience(value)}
                </option>
              ))}
            </Select>
          </Field>
          {audience === "ORGANIZATION" ? (
            <Field id="announcement-organization" label={t("organization")} error={err("organizationId")}>
              <Select id="announcement-organization" name="organizationId" defaultValue="">
                <option value="" disabled>
                  {t("organizationPlaceholder")}
                </option>
                {organizations.map((organization) => (
                  <option key={organization.id} value={organization.id}>
                    {organization.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>
        <p className="text-sm text-text-secondary">{t("languagesHint")}</p>
        <div className="grid gap-6 md:grid-cols-2">
          {language("En")}
          {language("Ar")}
        </div>
      </div>
    </DialogShell>
  );
}

// ── Unpublish ──────────────────────────────────────────────────────────────

export function UnpublishAnnouncementButton({ announcementId, title }: { announcementId: string; title: string }) {
  const t = useTranslations("AdminAnnouncements.unpublish");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full border-danger/30 text-danger-fg hover:bg-danger-bg sm:w-auto md:h-10"
          onClick={openDialog}
        >
          <EyeOff className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <UnpublishDialog {...dialog} announcementId={announcementId} title={title} />}
    />
  );
}

function UnpublishDialog({ open, onOpenChange, announcementId, title }: Dialog & { announcementId: string; title: string }) {
  const t = useTranslations("AdminAnnouncements.unpublish");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(unpublishAnnouncementAction, IDLE_ANNOUNCEMENT_STATE);
  useActionFeedback(state, { success: () => t("done") });
  useCloseOnSuccess(state, onOpenChange);
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { title })}
      description={t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={tShared("keep")}
      submitLabel={t("confirm")}
      submitVariant="destructive"
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="announcementId" value={announcementId} />
      {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
    </DialogShell>
  );
}
