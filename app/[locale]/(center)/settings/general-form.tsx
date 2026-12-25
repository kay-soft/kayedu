"use client";

import { startTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { saveGeneralSettingsAction } from "@/app/[locale]/(center)/settings/actions";
import { ToggleRow } from "@/components/settings/toggle-row";
import { ErrorSummary } from "@/components/shared/error-summary";
import { Field } from "@/components/shared/field";
import { FieldError, FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { CENTER_TIMEZONES } from "@/lib/branch-setup";
import { formatNumber } from "@/lib/format";
import { TEACHER_CONFIRM_DAYS } from "@/lib/request-offers";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";
import { ADDRESS_MAX, MAP_URL_MAX } from "@/lib/map-url";
import { MAX_EDIT_DEADLINE_HOURS, MAX_LATE_THRESHOLD, MAX_TIMEOUT_DAYS, generalSettingsSchema } from "@/lib/validation/settings";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { MAX_CENTER_VISIBILITY_DAYS, MAX_TEACHER_VISIBILITY_DAYS } from "@/lib/db/visibility";
import { useClientValidation } from "@/lib/ui/client-validation";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftSaved, useDraftState } from "@/lib/client/form-draft";

/** IANA zones a center in the region plausibly runs on. */
const TIMEZONES = CENTER_TIMEZONES;

export type GeneralSettingsValues = {
  teacherTimeoutDays: number | null;
  defaultLateThreshold: number;
  timezone: string;
  teacherEditDeadlineHours: number | null;
  centerDataVisibilityDays: number;
  teacherDataVisibilityDays: number;
  publicListing: boolean;
  /** Y9 (D-Y09) — "Any teacher can send class and session requests". */
  openToTeacherRequests: boolean;
  /** AA14 (U4) — how long a teacher has to confirm the branch's changes, in days. */
  teacherConfirmDays: number;
  /** Y15 (D-Y15) — the branch's address and Google Maps link ("" = not set). */
  address: string;
  mapUrl: string;
};

function GeneralSettingsFormFields({
  values,
}: {
  values: GeneralSettingsValues;
}) {
  const t = useTranslations("Settings.general");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("Settings.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(
    saveGeneralSettingsAction,
    IDLE_ACTION_STATE,
  );
  // The action's own schema, run before the round trip (docs/04 §14.2).
  const { clientErrors, check } = useClientValidation(generalSettingsSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;

  // AA3: the save answers with `state.status`, shown in the bar — the draft starts over from it.
  useDraftSaved(state.status === "saved" ? state : null);

  const [timeoutEnabled, setTimeoutEnabled] = useDraftState(
    "timeoutEnabled",
    values.teacherTimeoutDays !== null,
  );
  const [editDeadlineEnabled, setEditDeadlineEnabled] = useDraftState(
    "editDeadlineEnabled",
    values.teacherEditDeadlineHours !== null,
  );

  return (
    // `startTransition` with the form's FormData: `<form action>` resets an
    // uncontrolled form once the action returns, so a refused save lost every
    // edit on the page (DES, docs/04 §14.8).
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
    if (!check(event.currentTarget, formData)) return;
        startTransition(() => formAction(formData));
      }}
      className="@container flex flex-col gap-6"
      noValidate
    >
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />

      {state.error ? <FormMessage>{tErrors(state.error)}</FormMessage> : null}

      <ErrorSummary fieldErrors={fieldErrors} />

      {/* Y23 (D-Y23): cards side by side where the form is wide enough (48rem —
          a 1366px+ screen with the settings nav beside it), one column below;
          the last card, a single switch, takes the row. Z15: the two columns are
          CSS columns, not grid rows — rows of unequal cards left a blank block
          under every short one. */}
      <div className="@3xl:columns-2 @3xl:gap-4">

      <Card className="mb-4 break-inside-avoid">
        <CardHeader>
          <CardTitle>{t("operationsTitle")}</CardTitle>
          <CardDescription>{t("operationsDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="@container flex flex-col gap-4">
          <ToggleRow
            name="teacherTimeoutEnabled"
            label={t("timeoutLabel")}
            description={t("timeoutDescription")}
            checked={timeoutEnabled}
            onCheckedChange={setTimeoutEnabled}
            note={
              <div className="flex min-w-0 flex-col gap-1.5 @md:max-w-56">
                <Label htmlFor="teacherTimeoutDays">{t("timeoutDays")}</Label>
                <Input
                  id="teacherTimeoutDays"
                  name="teacherTimeoutDays"
                  type="number"
                  dir="ltr"
                  inputMode="numeric"
                  min={1}
                  max={MAX_TIMEOUT_DAYS}
                  step={1}
                  disabled={!timeoutEnabled}
                  defaultValue={values.teacherTimeoutDays ?? 30}
                  aria-invalid={
                    fieldErrors?.teacherTimeoutDays ? true : undefined
                  }
                />
                {fieldErrors?.teacherTimeoutDays ? (
                  <FieldError>
                    {tErrors(fieldErrors.teacherTimeoutDays)}
                  </FieldError>
                ) : null}
              </div>
            }
          />

          <div className="grid gap-4 @md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="defaultLateThreshold">
                {t("lateThreshold")}
              </Label>
              <Input
                id="defaultLateThreshold"
                name="defaultLateThreshold"
                type="number"
                dir="ltr"
                inputMode="numeric"
                min={0}
                max={MAX_LATE_THRESHOLD}
                step={1}
                defaultValue={values.defaultLateThreshold}
                aria-invalid={
                  fieldErrors?.defaultLateThreshold ? true : undefined
                }
              />
              <p className="text-xs text-text-muted">
                {t("lateThresholdHint")}
              </p>
              {fieldErrors?.defaultLateThreshold ? (
                <FieldError>
                  {tErrors(fieldErrors.defaultLateThreshold)}
                </FieldError>
              ) : null}
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="timezone">{t("timezone")}</Label>
              <Select
                id="timezone"
                name="timezone"
                defaultValue={values.timezone}
              >
                {TIMEZONES.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <ToggleRow
            name="teacherEditDeadlineEnabled"
            label={t("editDeadlineLabel")}
            description={t("editDeadlineDescription")}
            checked={editDeadlineEnabled}
            onCheckedChange={setEditDeadlineEnabled}
            note={
              <div className="flex min-w-0 flex-col gap-1.5 @md:max-w-56">
                <Label htmlFor="teacherEditDeadlineHours">
                  {t("editDeadlineHours")}
                </Label>
                <Input
                  id="teacherEditDeadlineHours"
                  name="teacherEditDeadlineHours"
                  type="number"
                  dir="ltr"
                  inputMode="numeric"
                  min={1}
                  max={MAX_EDIT_DEADLINE_HOURS}
                  step={1}
                  disabled={!editDeadlineEnabled}
                  defaultValue={values.teacherEditDeadlineHours ?? 48}
                  aria-invalid={
                    fieldErrors?.teacherEditDeadlineHours ? true : undefined
                  }
                />
                {fieldErrors?.teacherEditDeadlineHours ? (
                  <FieldError>
                    {tErrors(fieldErrors.teacherEditDeadlineHours)}
                  </FieldError>
                ) : null}
              </div>
            }
          />
        </CardContent>
      </Card>

      {/* UI1: second, so the two columns end near each other. */}
      <Card className="mb-4 break-inside-avoid">
        <CardHeader>
          <CardTitle>{t("publicListingTitle")}</CardTitle>
          <CardDescription>{t("publicListingDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="@container">
          <ToggleRow
            name="publicListing"
            label={t("publicListingLabel")}
            description={t("publicListingHint")}
            defaultChecked={values.publicListing}
          />
        </CardContent>
      </Card>

      <Card className="mb-4 break-inside-avoid">
        <CardHeader>
          <CardTitle>{t("visibilityTitle")}</CardTitle>
          <CardDescription>{t("visibilityDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="@container">
          {/* U6: two windows, each with its cap and one line on what it covers. */}
          <div className="grid gap-4 @md:grid-cols-2">
            {(
              [
                ["centerDataVisibilityDays", MAX_CENTER_VISIBILITY_DAYS, "visibilityCenter"],
                ["teacherDataVisibilityDays", MAX_TEACHER_VISIBILITY_DAYS, "visibilityTeacher"],
              ] as const
            ).map(([name, max, key]) => (
              <div key={name} className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={name}>{t(`${key}.label`)}</Label>
                <Input
                  id={name}
                  name={name}
                  type="number"
                  dir="ltr"
                  inputMode="numeric"
                  min={1}
                  max={max}
                  step={1}
                  defaultValue={values[name]}
                  aria-invalid={fieldErrors?.[name] ? true : undefined}
                  className="@md:max-w-56"
                />
                <p className="text-xs text-text-muted">{t(`${key}.hint`, { max })}</p>
                {fieldErrors?.[name] ? <FieldError>{tErrors(fieldErrors[name])}</FieldError> : null}
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-text-muted">{t("visibilityHint")}</p>
        </CardContent>
      </Card>

      {/* Y15 (D-Y15): where the branch is — shown on its Discover page, and on
          Explore while it is listed. */}
      <Card className="mb-4 break-inside-avoid">
        <CardHeader>
          <CardTitle>{t("locationTitle")}</CardTitle>
          <CardDescription>{t("locationDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="@container">
          <div className="grid gap-4 @md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="address">{t("addressLabel")}</Label>
              <Input
                id="address"
                name="address"
                dir="auto"
                maxLength={ADDRESS_MAX}
                autoComplete="street-address"
                defaultValue={values.address}
                aria-invalid={fieldErrors?.address ? true : undefined}
                aria-describedby="address-hint"
              />
              <p id="address-hint" className="text-xs text-text-muted">
                {t("addressHint", { max: ADDRESS_MAX })}
              </p>
              {fieldErrors?.address ? <FieldError>{tErrors(fieldErrors.address)}</FieldError> : null}
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="mapUrl">{t("mapUrlLabel")}</Label>
              <Input
                id="mapUrl"
                name="mapUrl"
                type="url"
                dir="ltr"
                inputMode="url"
                maxLength={MAP_URL_MAX}
                placeholder="https://maps.app.goo.gl/…"
                defaultValue={values.mapUrl}
                aria-invalid={fieldErrors?.mapUrl ? true : undefined}
                aria-describedby="mapUrl-hint"
              />
              <p id="mapUrl-hint" className="text-xs text-text-muted">
                {t("mapUrlHint")}
              </p>
              {fieldErrors?.mapUrl ? <FieldError>{tErrors(fieldErrors.mapUrl)}</FieldError> : null}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-4 break-inside-avoid @3xl:mt-4 @3xl:[column-span:all]">
        <CardHeader>
          <CardTitle>{t("teacherRequestsTitle")}</CardTitle>
          <CardDescription>{t("teacherRequestsDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="@container">
          <ToggleRow
            name="openToTeacherRequests"
            label={t("teacherRequestsLabel")}
            description={t("teacherRequestsHint")}
            defaultChecked={values.openToTeacherRequests}
          />
          <Field
            id="teacherConfirmDays"
            label={t("teacherConfirmDays")}
            hint={t("teacherConfirmDaysHint")}
            error={fieldErrors?.teacherConfirmDays ? tErrors(fieldErrors.teacherConfirmDays) : undefined}
            className="mt-4 @lg:max-w-xs"
          >
            <Select id="teacherConfirmDays" name="teacherConfirmDays" defaultValue={String(values.teacherConfirmDays)}>
              {TEACHER_CONFIRM_DAYS.map((days) => (
                <option key={days} value={days}>
                  {t("teacherConfirmDaysOption", { count: days, days: formatNumber(days, locale) })}
                </option>
              ))}
            </Select>
          </Field>
        </CardContent>
      </Card>

      </div>

      {/* Y5 (D-Y05): "Allow teacher assistants" is a platform-admin setting now —
          /admin/centers/[id] → Settings. This form never posts it. */}

      {/* The save bar stays at the foot of the screen on a long page and says
          what happened where the press was (the success is also a toast). */}
      <div className="sticky bottom-0 z-10 short:static -mx-1 flex flex-col gap-2 rounded-xl border border-border bg-surface/95 p-3 shadow-popover backdrop-blur sm:flex-row sm:items-center sm:justify-end">
        {state.error ? (
          <FormMessage className="sm:me-auto">{tErrors(state.error)}</FormMessage>
        ) : state.status === "saved" ? (
          <FormMessage tone="success" className="sm:me-auto">
            {tCommon("saved")}
          </FormMessage>
        ) : null}
        <SubmitButton className="w-full sm:w-auto">{tCommon("save")}</SubmitButton>
      </div>
    </form>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function GeneralSettingsForm(props: Parameters<typeof GeneralSettingsFormFields>[0]) {
  return (
    <FormDraft form="general-settings">
      <GeneralSettingsFormFields {...props} />
    </FormDraft>
  );
}
