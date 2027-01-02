"use client";

import { startTransition, useState } from "react";
import { Download, Pencil, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { deleteOwnContactAction, editOwnContactAction } from "@/app/[locale]/(teacher)/teacher/students/private/actions";
import { ParentFields } from "@/components/center/student-fields";
import { WhoseNumber } from "@/components/center/whose-number";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { ErrorSummary } from "@/components/shared/error-summary";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { SubmitButton } from "@/components/shared/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadExcel } from "@/lib/client/download-file";
import type { OwnContact } from "@/lib/db/private-contacts";
import { PHONE_INPUT_MAX, formatPhone } from "@/lib/phone";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useClientValidation } from "@/lib/ui/client-validation";
import { IDLE_OWN_CONTACT_STATE, ownContactEditSchema } from "@/lib/validation/own-contacts";

/** A refusal in words: this page's own, else "try again". */
function useErrorText() {
  const t = useTranslations("OwnStudents.errors");
  return (key: string) => (t.has(key) ? t(key) : t("failed"));
}

type EditProps = { contactId: string; name: string; contact: OwnContact };

/** ADD7 (D-ADD7-8, -20): the teacher corrects one contact of theirs. */
export function EditOwnContactButton(props: EditProps) {
  const t = useTranslations("OwnStudents.edit");
  return (
    <DialogLauncher
      draft={`own-contact-${props.contactId}`}
      button={(open) => (
        <Button type="button" variant="outline" onClick={open} aria-label={t("buttonFor", { name: props.name })} className="h-11 px-4 md:dense:h-10">
          <Pencil className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <EditDialog {...dialog} {...props} />}
    />
  );
}

/**
 * Submits through `onSubmit` (docs/04 §11.15): a new number is asked about, "Whose is
 * the new number?", and what was typed stays in place while it is.
 */
function EditDialog({ open, onOpenChange, contactId, name, contact }: EditProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("OwnStudents.edit");
  const tPeople = useTranslations("People.fields");
  const tErrors = useTranslations("People.errors");
  const tOwn = useTranslations("OwnContact");
  const tCommon = useTranslations("Settings.common");
  const tWhose = useTranslations("OwnStudents.phoneChange");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, save, pending] = useGuardedActionState(editOwnContactAction, IDLE_OWN_CONTACT_STATE);
  const { clientErrors, check } = useClientValidation(ownContactEditSchema);
  useActionFeedback(state, {
    success: (status) => {
      if (status !== "saved") return null;
      onOpenChange(false);
      return t("saved");
    },
  });
  const errors = clientErrors ?? state.fieldErrors ?? {};
  const say = (key: string | undefined) => (key ? tErrors(key, { minutes: state.minutes ?? 60 }) : undefined);
  const id = `own-contact-${contactId}`;
  const phone = (field: "phone" | "altPhone", optional: boolean) => (
    <Field id={`${id}-${field}`} label={tOwn(field)} optional={optional} error={say(errors[field])}>
      <Input
        id={`${id}-${field}`}
        name={field}
        type="tel"
        inputMode="tel"
        dir="ltr"
        autoComplete="off"
        defaultValue={formatPhone(contact[field])}
        maxLength={PHONE_INPUT_MAX}
        placeholder={tPeople("phonePlaceholder")}
        aria-invalid={errors[field] ? true : undefined}
      />
    </Field>
  );
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("title", { name })}
      description={t("description")}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("submit")}
      submitPending={pending}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          if (check(event.currentTarget, formData)) startTransition(() => save(formData));
        },
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="contactId" value={contactId} />
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <ErrorSummary fieldErrors={errors} />
        <NamePairFields
          idPrefix={id}
          values={{ firstName: contact.firstName, lastName: contact.lastName, firstNameAr: contact.firstNameAr ?? "", lastNameAr: contact.lastNameAr ?? "" }}
          error={(field) => errors[field]}
          translateOther={(key) => tErrors(key)}
        />
        <FieldGrid>
          {phone("phone", false)}
          {phone("altPhone", true)}
          {state.status === "askWhose" ? (
            <div className="col-span-full">
              <WhoseNumber text={(key) => tWhose(key)} />
            </div>
          ) : null}
          <Field id={`${id}-email`} label={tOwn("email")} optional error={say(errors.email)} className="col-span-full">
            <Input id={`${id}-email`} name="email" type="email" dir="ltr" autoComplete="off" maxLength={254} defaultValue={contact.email ?? ""} aria-invalid={errors.email ? true : undefined} />
          </Field>
        </FieldGrid>
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <p className="text-sm font-medium text-text-primary">{tOwn("parent")}</p>
          <ParentFields
            idPrefix={id}
            values={{
              parentFirstName: contact.parentFirstName ?? undefined,
              parentLastName: contact.parentLastName ?? undefined,
              parentFirstNameAr: contact.parentFirstNameAr ?? undefined,
              parentLastNameAr: contact.parentLastNameAr ?? undefined,
              parentPhone: contact.parentPhone ?? undefined,
              parentAltPhone: contact.parentAltPhone ?? undefined,
            }}
            fieldErrors={errors}
          />
        </div>
      </div>
    </DialogShell>
  );
}

/** Deletes the contact alone: the student stays where they are. */
export function DeleteOwnContactButton({ contactId, name, gone }: { contactId: string; name: string; gone: boolean }) {
  const t = useTranslations("OwnStudents.delete");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, remove, pending] = useGuardedActionState(deleteOwnContactAction, IDLE_OWN_CONTACT_STATE);
  useActionFeedback(state, { success: t("done") });
  return (
    <>
      <ConfirmAction
        label={t("button")}
        icon={<Trash2 className="size-4" aria-hidden />}
        triggerClassName="h-11 px-4 text-error md:dense:h-10"
        title={t("title", { name })}
        description={t(gone ? "descriptionGone" : "description")}
        confirmLabel={t("confirm")}
        action={remove}
        fields={{ locale, contactId }}
        disabled={pending}
      />
      {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
    </>
  );
}

/** Every contact on the list, as one Excel file. */
export function DownloadOwnContactsButton() {
  const t = useTranslations("OwnStudents.download");
  const errorText = useErrorText();
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ key: string } | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <SubmitButton
        variant="outline"
        pending={pending}
        pendingLabel={t("preparing")}
        className="w-full sm:w-auto"
        onClick={async () => {
          setPending(true);
          const error = await downloadExcel("/api/private-students-export", { locale }, "kayedu-my-students.xlsx");
          setFailure(error ? { key: error } : null);
          setPending(false);
        }}
      >
        <Download className="size-4" aria-hidden />
        {t("button")}
      </SubmitButton>
      {failure ? <AnswerMessage answer={failure}>{errorText(failure.key)}</AnswerMessage> : null}
    </div>
  );
}
