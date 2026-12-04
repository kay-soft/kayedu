"use client";

import { useTranslations } from "next-intl";

import { RequestFormSection } from "@/components/teacher/request-form-section";
import { Field, FieldGrid } from "@/components/shared/field";
import { Input } from "@/components/ui/input";

/** The signed-in teacher's own account details, shown on a request to a branch they don't teach at. */
export type RequestContact = {
  name: string;
  email: string | null;
  /** Prefilled from the account's own `contactPhone` (Account settings), editable here. */
  phone: string;
};

/**
 * "Your contact details" on a request to a branch where the teacher is not a
 * member (Y9, D-Y09): the account's name and email, read-only (they come from
 * the account, and approving adds that very account — no matching), and a
 * phone the branch can call, prefilled and editable. The server normalises the
 * phone through `lib/phone.ts`; it is shown to the branch's staff and is never
 * an identity key.
 */
export function RequestContactFields({
  idPrefix,
  contact,
  error,
}: {
  idPrefix: string;
  contact: RequestContact;
  error?: string;
}) {
  const t = useTranslations("TeacherRequests.contact");
  return (
    <RequestFormSection title={t("title")} description={t("description")}>
      <FieldGrid cols={3}>
        <Field id={`${idPrefix}-contact-name`} label={t("name")}>
          <Input id={`${idPrefix}-contact-name`} value={contact.name} readOnly />
        </Field>
        <Field id={`${idPrefix}-contact-email`} label={t("email")}>
          <Input id={`${idPrefix}-contact-email`} value={contact.email ?? ""} dir="ltr" readOnly />
        </Field>
        <Field id={`${idPrefix}-contactPhone`} label={t("phone")} hint={t("phoneHint")} optional error={error}>
          <Input
            id={`${idPrefix}-contactPhone`}
            name="contactPhone"
            type="tel"
            dir="ltr"
            inputMode="tel"
            autoComplete="tel"
            defaultValue={contact.phone}
          />
        </Field>
      </FieldGrid>
    </RequestFormSection>
  );
}
