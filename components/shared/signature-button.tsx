"use client";

import { startTransition, useEffect, useId, useRef, useState, useTransition } from "react";
import { Eraser, PenLine, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { AnswerMessage } from "@/components/shared/answer-message";
import { ComingSoonNote } from "@/components/shared/coming-soon-note";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { SignaturePad } from "@/components/shared/signature-pad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notify } from "@/components/ui/toast";
import { signaturePng, signaturePngFromFile } from "@/lib/client/signature-image";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_ACTION_STATE, type ActionState } from "@/lib/validation/form";

type ServerAction = (state: ActionState, formData: FormData) => Promise<ActionState>;

export type SignatureControlsProps = {
  membershipId: string;
  /** Whose signature it is; null for one's own. */
  personName: string | null;
  hasSignature: boolean;
  /** A 10-minute link to the one in place, for the preview. */
  signatureUrl: string | null;
  /** The server's `MEDIA_UPLOADS_ENABLED`. */
  enabled: boolean;
  saveAction: ServerAction;
  removeAction: ServerAction;
};

/**
 * "Signature" (AA7, T29; docs/04 §11.43): draw one or choose a PNG, and remove
 * the one in place. The same controls in Users & Roles and on the person's own
 * Account page; each passes its own Server Actions, which re-check who may.
 */
export function SignatureControls(props: SignatureControlsProps) {
  const t = useTranslations("Signatures");
  const locale = useLocale();
  const { membershipId, personName, hasSignature, removeAction } = props;

  // Remove answers from its own callback, as Users & Roles' Remove does.
  const [removing, startRemove] = useTransition();
  const remove = (formData: FormData) => {
    startRemove(async () => {
      const result = await removeAction(IDLE_ACTION_STATE, formData);
      if (result.error) notify("error", t.has(`errors.${result.error}`) ? t(`errors.${result.error}`) : t("errors.failed"));
      else notify("success", t("removed"));
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <DialogLauncher
        button={(openDialog) => (
          <Button
            type="button"
            variant="outline"
            className="h-11 px-3 md:h-10"
            aria-label={
              personName ? t(hasSignature ? "changeFor" : "addFor", { name: personName }) : undefined
            }
            onClick={openDialog}
          >
            <PenLine className="size-4" aria-hidden />
            {hasSignature ? t("change") : t("add")}
          </Button>
        )}
        render={(dialog) => <SignatureDialog {...props} {...dialog} />}
      />
      {hasSignature ? (
        <ConfirmAction
          iconOnly
          label={personName ? t("removeFor", { name: personName }) : t("remove")}
          icon={<Trash2 className="size-4" aria-hidden />}
          variant="ghost"
          triggerClassName="size-11 p-0 md:size-10"
          title={t("removeConfirm.title")}
          description={t("removeConfirm.body")}
          confirmLabel={t("remove")}
          action={remove}
          disabled={removing}
          fields={{ locale, membershipId }}
        />
      ) : null}
    </div>
  );
}

function SignatureDialog({
  membershipId,
  personName,
  hasSignature,
  signatureUrl,
  enabled,
  saveAction,
  open,
  onOpenChange,
}: SignatureControlsProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("Signatures");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const fileId = useId();

  const canvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const [state, formAction, pending] = useGuardedActionState(saveAction, IDLE_ACTION_STATE);
  useActionFeedback(state, { success: t("saved") });
  const saved = state.status === "saved";
  useEffect(() => {
    if (saved) onOpenChange(false);
  }, [saved, onOpenChange]);

  const errorText = (key: string) => (t.has(`errors.${key}`) ? t(`errors.${key}`) : t("errors.failed"));

  const clearDrawing = () => {
    setDrawn(false);
    setResetKey((current) => current + 1);
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={personName ? t("titleFor", { name: personName }) : t("title")}
      description={t("description")}
      cancelLabel={tCommon("cancel")}
      submitLabel={enabled ? t("save") : undefined}
      submitPending={pending}
      submitDisabled={pending || (!drawn && !file)}
      formProps={{
        action: async () => {
          setLocalError(null);
          const image = file ? await signaturePngFromFile(file) : canvas.current ? await signaturePng(canvas.current) : null;
          if (!image || !image.ok) {
            setLocalError(image?.error ?? "signatureMissing");
            return;
          }
          const formData = new FormData();
          formData.set("locale", locale);
          formData.set("membershipId", membershipId);
          formData.set("signature", image.file);
          startTransition(() => formAction(formData));
        },
      }}
    >
      {!enabled ? (
        <ComingSoonNote />
      ) : (
        <div className="flex flex-col gap-4">
          {localError ? <FormMessage>{errorText(localError)}</FormMessage> : state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}

          {hasSignature ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-text-primary">{t("current")}</p>
              <div className="theme-light flex h-20 items-center justify-center rounded-lg border border-border bg-surface p-2">
                {signatureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a private object's 10-minute link
                  <img src={signatureUrl} alt={t("currentAlt")} referrerPolicy="no-referrer" className="max-h-full max-w-full object-contain" />
                ) : (
                  <span className="text-xs text-text-secondary">{t("noPreview")}</span>
                )}
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-text-primary">{hasSignature ? t("drawNew") : t("draw")}</p>
              <Button
                type="button"
                variant="ghost"
                className="h-11 px-3 md:h-10"
                disabled={!drawn}
                onClick={clearDrawing}
              >
                <Eraser className="size-4" aria-hidden />
                {t("clear")}
              </Button>
            </div>
            <SignaturePad
              canvasRef={canvas}
              resetKey={resetKey}
              label={t("padLabel")}
              // The last thing done is what is saved: a drawing drops a chosen file, and the other way round.
              onInk={() => {
                setDrawn(true);
                setFile(null);
                if (fileInput.current) fileInput.current.value = "";
                setLocalError(null);
              }}
            />
          </div>

          <Field id={fileId} label={t("upload")} hint={file ? t("uploadChosen", { name: file.name }) : t("uploadHint")}>
            <Input
              id={fileId}
              ref={fileInput}
              type="file"
              accept="image/png"
              className="py-2.5"
              onChange={(event) => {
                const chosen = event.currentTarget.files?.[0] ?? null;
                setFile(chosen);
                if (chosen) clearDrawing();
                setLocalError(null);
              }}
            />
          </Field>
        </div>
      )}
    </DialogShell>
  );
}
