"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { inviteParentAction } from "@/app/[locale]/account/family-actions";
import { useStudentCodeAction } from "@/app/[locale]/account/family-controls";
import { saveStudyDetailsAction } from "@/app/[locale]/account/study-actions";
import type { ParentCodeCopy } from "@/components/family/parent-code-content";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { LinkButton } from "@/components/shared/link-button";
import { SubmitButton } from "@/components/shared/submit-button";
import { GradeBlockers } from "@/components/student/grade-blockers";
import { StudyPicker } from "@/components/student/study-picker";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useRouter } from "@/lib/i18n/navigation";
import { PHONE_INPUT_MAX } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import type { StudyPickerData } from "@/lib/student-grade-options";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_STUDY_STATE } from "@/lib/validation/account";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftSaved, useDraftState } from "@/lib/client/form-draft";

/**
 * The two onboarding steps (docs/04 §11.23). Step 1 saves the account's grade
 * and education system (both required, AA4) and moves on by itself; step 2 is F3's invite — the same action, one
 * declared parent, the code shown once — and is skippable. Both end at
 * Discover. Nothing here is a gate: the portal around it stays reachable.
 */
function OnboardingFlowFields({
  data,
  gradeId,
  educationSystemId,
  canInviteParent: placeLeft,
  copy,
}: {
  data: StudyPickerData;
  gradeId: string;
  educationSystemId: string;
  canInviteParent: boolean;
  copy: ParentCodeCopy;
}) {
  // BUG3: decided once — the invitation made here may take the last place, and its step must not leave with it.
  const [canInviteParent] = useState(placeLeft);
  const t = useTranslations("Onboarding.student");
  const tErrors = useTranslations("Account.errors");
  const locale = useLocale();
  const router = useRouter();
  const [state, formAction] = useGuardedActionState(saveStudyDetailsAction, IDLE_STUDY_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("saved") });

  const gradeSaved = state.status === "saved";
  // AA3: a language switch during the parent step comes back to it, not to the grade.
  const [reached, setReached] = useDraftState<"grade" | "parent">("step", "grade");
  if (gradeSaved && reached === "grade") setReached("parent");
  const step: "grade" | "parent" = (gradeSaved || reached === "parent") && canInviteParent ? "parent" : "grade";

  // Nothing left to ask (no free parent slot): straight to Discover.
  useEffect(() => {
    if (gradeSaved && !canInviteParent) router.push(ROUTES.studentDiscover);
  }, [gradeSaved, canInviteParent, router]);

  const errorText = (key: string | undefined) =>
    key ? (tErrors.has(key) ? tErrors(key) : tErrors("failed")) : undefined;

  if (step === "parent") return <ParentStep copy={copy} />;

  return (
    <Card>
      <CardHeader>
        <p className="text-xs font-medium text-text-secondary">
          {t("step", { current: 1, total: canInviteParent ? 2 : 1 })}
        </p>
        <CardTitle>{t("gradeTitle")}</CardTitle>
        <CardDescription>{t("gradeDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="flex flex-col gap-4" noValidate>
          <DraftNote />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="signUp" value="true" />
          <StudyPicker
            data={data}
            defaultGradeId={gradeId}
            defaultSystemId={educationSystemId}
            idPrefix="onboarding"
            errors={{
              gradeId: errorText(state.fieldErrors?.gradeId),
              educationSystemId: errorText(state.fieldErrors?.educationSystemId),
            }}
          />
          {state.error === "classesRunning" && state.blockers ? (
            <GradeBlockers blockers={state.blockers} />
          ) : state.error ? (
            <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage>
          ) : null}
          <SubmitButton className="w-full sm:w-fit" pendingLabel={t("saving")}>
            {t("continue")}
          </SubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function OnboardingFlow(props: Parameters<typeof OnboardingFlowFields>[0]) {
  return (
    <FormDraft form="onboarding">
      <OnboardingFlowFields {...props} />
    </FormDraft>
  );
}

function ParentStep({ copy }: { copy: ParentCodeCopy }) {
  const t = useTranslations("Onboarding.student");
  const tInvite = useTranslations("Family.invite");
  const tErrors = useTranslations("Family.errors");
  const locale = useLocale();
  // BUG3 (note 15): the same window as Account's, beside this page.
  const [state, formAction] = useStudentCodeAction(inviteParentAction, copy);
  const issued = state.status === "issued";
  useDraftSaved(issued ? state : null);
  const fieldError = (name: string) => (state.fieldErrors?.[name] ? tErrors(state.fieldErrors[name]) : undefined);

  if (issued) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("parentInvitedTitle")}</CardTitle>
          <CardDescription>{t("parentInvitedDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <LinkButton href={ROUTES.studentDiscover} variant="default" className="w-full sm:w-fit">
            {t("toDiscover")}
          </LinkButton>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <p className="text-xs font-medium text-text-secondary">{t("step", { current: 2, total: 2 })}</p>
        <CardTitle>{t("parentTitle")}</CardTitle>
        <CardDescription>{t("parentDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="flex flex-col gap-4" noValidate>
          <DraftNote />
          <input type="hidden" name="locale" value={locale} />
          {/* Z12 (D-Z12): the parent's name in English and in Arabic, both required here. */}
          <NamePairFields
            idPrefix="onboarding"
            parent
            error={(field) => state.fieldErrors?.[field]}
            translateOther={(key) => tErrors(key)}
          />
          <Field
            id="onboarding-parent-phone"
            label={tInvite("phone")}
            hint={tInvite("phoneHint")}
            error={fieldError("parentPhone")}
          >
            <Input
              id="onboarding-parent-phone"
              name="parentPhone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              dir="ltr"
              placeholder="01012345678"
              required
              maxLength={PHONE_INPUT_MAX}
            />
          </Field>
          {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
          <div className="grid gap-2 sm:flex sm:flex-wrap">
            <SubmitButton className="w-full sm:w-auto" pendingLabel={t("saving")}>
              {tInvite("submit")}
            </SubmitButton>
            <LinkButton href={ROUTES.studentDiscover} className="w-full sm:w-auto">
              {t("skip")}
            </LinkButton>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
