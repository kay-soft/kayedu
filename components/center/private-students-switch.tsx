"use client";

import { ShieldCheck, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { setBringRightAction } from "@/app/[locale]/(center)/teachers/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_BRING_STATE } from "@/lib/validation/private-students";

/** ADD6 (D-ADD6-2): the branch lets this teacher bring private students, or stops. Both ask first: it is a decision about every student to come. */
export function PrivateStudentsSwitch({ membershipId, on, name }: { membershipId: string; on: boolean; name: string }) {
  const t = useTranslations("Teachers.privateStudents");
  const tErrors = useTranslations("Teachers.privateStudents.errors");
  const locale = useLocale();
  const [state, action, pending] = useGuardedActionState(setBringRightAction, IDLE_BRING_STATE);
  useActionFeedback(state, {
    success: (status) => (status === "switchedOn" ? t("switchedOn") : t("switchedOff")),
    error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("failed")),
  });
  const words = on ? ("off" as const) : ("on" as const);
  return (
    <ConfirmAction
      label={t(`${words}.button`)}
      icon={on ? <X className="size-4" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
      variant="outline"
      tone={on ? "destructive" : "default"}
      triggerClassName="h-11 w-full px-4 sm:w-fit"
      title={t(`${words}.title`, { name })}
      description={t(`${words}.body`)}
      confirmLabel={t(`${words}.button`)}
      cancelLabel={t("cancel")}
      disabled={pending}
      action={action}
      fields={{ locale, membershipId, on: on ? "false" : "true" }}
    />
  );
}
