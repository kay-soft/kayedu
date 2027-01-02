"use client";

import { ImageUp, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { removeCenterLogoAction, updateCenterLogoAction } from "@/app/[locale]/(center)/settings/actions";
import { shrinkImageForUpload } from "@/components/center/resize-image";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { ComingSoonNote } from "@/components/shared/coming-soon-note";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MAX_LOGO_BYTES } from "@/lib/storage-paths";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { newestAnswer } from "@/lib/ui/answers";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";

/**
 * Change or remove the branch logo (F8). The browser shrinks a large picture
 * first (D-27 (b)); the server re-checks the bytes, type and size.
 */
export function LogoForm({
  branchName,
  themeColor,
  logoSrc,
  uploadsEnabled,
}: {
  branchName: string;
  themeColor: string;
  logoSrc: string | null;
  /** `MEDIA_UPLOADS_ENABLED`: off, the controls say "Coming soon" and nothing is stored. */
  uploadsEnabled: boolean;
}) {
  const t = useTranslations("Settings.branding");
  const tToast = useTranslations("Toasts");
  const locale = useLocale();

  const [state, formAction] = useGuardedActionState(updateCenterLogoAction, IDLE_ACTION_STATE);
  const [removeState, removeFormAction] = useGuardedActionState(removeCenterLogoAction, IDLE_ACTION_STATE);
  useActionFeedback(state, { success: tToast("logoSaved") });
  useActionFeedback(removeState, { success: tToast("logoRemoved") });

  const answer = newestAnswer(state, removeState);
  const error = answer.error;

  return (
    // Z15 — wide enough (42rem), the logo and name sit beside the upload form, not above a form stretched across the page.
    <Card className="@container">
      <CardContent className="grid gap-4 @2xl:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] @2xl:items-start @2xl:gap-6">
        <div className="flex items-center gap-3">
          <BrandAvatar name={branchName} logoUrl={logoSrc} themeColor={themeColor} size="lg" />
          <p className="min-w-0 break-words text-sm font-medium text-text-primary">{branchName}</p>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
        {!uploadsEnabled ? <ComingSoonNote /> : null}

        {uploadsEnabled && error ? <AnswerMessage answer={answer}>{t.has(`errors.${error}`) ? t(`errors.${error}`) : t("errors.failed")}</AnswerMessage> : null}

        {uploadsEnabled ? (
        <form
          action={async (formData) => {
            const logo = formData.get("logo");
            if (logo instanceof File && logo.size > 0) {
              formData.set("logo", await shrinkImageForUpload(logo, MAX_LOGO_BYTES, 512));
            }
            formAction(formData);
          }}
          noValidate
          className="flex flex-col gap-3"
        >
          <input type="hidden" name="locale" value={locale} />
          <Field id="branch-logo" label={t("label")} hint={t("hint")}>
            <Input
              id="branch-logo"
              name="logo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              required
              className="py-2.5"
            />
          </Field>
          <SubmitButton className="w-full sm:w-auto sm:self-start">
            <ImageUp className="size-4" aria-hidden />
            {t("upload")}
          </SubmitButton>
        </form>
        ) : null}

        {uploadsEnabled && logoSrc ? (
          <ConfirmAction
            label={t("remove")}
            icon={<Trash2 className="size-4" aria-hidden />}
            variant="destructive"
            triggerClassName="w-full sm:w-auto sm:self-start"
            title={t("removeConfirm.title")}
            description={t("removeConfirm.body")}
            action={removeFormAction}
            fields={{ locale }}
          />
        ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
