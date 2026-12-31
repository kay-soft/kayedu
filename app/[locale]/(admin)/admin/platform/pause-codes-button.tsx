"use client";

import { MessageCircle, MessageCircleOff } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_PAUSE_CODES_STATE } from "@/app/[locale]/(admin)/admin/platform/action-state";
import { pauseCodesAction } from "@/app/[locale]/(admin)/admin/platform/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

/** "Stop all codes", or "Send codes again" while they are stopped (FIX2, D-FIX2-7). Asks first. */
export function PauseCodesButton({ paused }: { paused: boolean }) {
  const t = useTranslations("AdminPlatform.phoneCodes");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(pauseCodesAction, IDLE_PAUSE_CODES_STATE);
  useActionFeedback(state, { success: (status) => t(status === "stopped" ? "stop.done" : "start.done"), error: (key) => t(`errors.${key}`) });
  const text = paused ? "start" : "stop";
  return (
    <ConfirmAction
      key={text}
      label={t(`${text}.open`)}
      icon={paused ? <MessageCircle className="size-4" aria-hidden /> : <MessageCircleOff className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full sm:w-auto"
      title={t(`${text}.title`)}
      description={t(`${text}.description`)}
      confirmLabel={t(`${text}.confirm`)}
      tone={paused ? "default" : "destructive"}
      action={formAction}
      fields={{ locale, paused: paused ? "no" : "yes" }}
      disabled={pending}
    />
  );
}
