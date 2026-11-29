"use client";

import { useLocale, useTranslations } from "next-intl";

import { IDLE_ADMIN_ACTION_STATE } from "@/app/[locale]/(admin)/admin/centers/action-state";
import { updateBranchAssistantsSettingAction } from "@/app/[locale]/(admin)/admin/centers/actions";
import { ToggleRow } from "@/components/settings/toggle-row";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { useGuardedActionState } from "@/lib/ui/action-feedback";

/**
 * Y5 (D-Y05) — the branch settings only a platform admin changes, on the
 * branch's admin page: today one switch, "Allow teacher assistants"
 * (W7b, D-W19/D-W37), which left the branch's own Settings → General. The
 * same column as before (default on); saving writes it and its audit row
 * together (`setTeacherAssistantsAllowed`).
 */
export function BranchSettingsForm({
  centerId,
  allowTeacherAssistants,
}: {
  centerId: string;
  allowTeacherAssistants: boolean;
}) {
  const t = useTranslations("AdminCenters");
  const tErrors = useTranslations("AdminCenters.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(
    updateBranchAssistantsSettingAction,
    IDLE_ADMIN_ACTION_STATE,
  );

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={centerId} />

      <ToggleRow
        name="allowTeacherAssistants"
        label={t("detail.assistantsLabel")}
        description={t("detail.assistantsHint")}
        defaultChecked={allowTeacherAssistants}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SubmitButton className="sm:w-auto">{t("detail.saveSettings")}</SubmitButton>
        {state.error ? <FormMessage>{tErrors(state.error)}</FormMessage> : null}
        {state.status === "saved" ? (
          <FormMessage tone="success">{t("detail.settingsSaved")}</FormMessage>
        ) : null}
      </div>
    </form>
  );
}
