"use client";

import { useTranslations } from "next-intl";

import { NamePairFields } from "@/components/shared/name-pair-fields";

/**
 * A person's name **as this center has it on file** — a center-local field on
 * `StudentProfile`/`Membership`, exactly like the contact fields in
 * `components/center/contact-fields.tsx` (docs/01-data-model.md §6). Seeded
 * from the global `User` when this center's record is created, then always
 * editable here, independently of any other center, with no lock of any kind.
 *
 * Z12 (D-Z12): the name is typed in English and in Arabic, both required —
 * the shared `NamePairFields` block (docs/04 §5 "The name pair"). Editing an
 * old record with one language missing asks for it before save.
 */
export type PersonValues = {
  firstName?: string;
  lastName?: string;
  firstNameAr?: string;
  lastNameAr?: string;
};

export function PersonFields({
  idPrefix,
  values,
  fieldErrors,
  autoFocus,
  ownProfile,
}: {
  idPrefix: string;
  values?: PersonValues;
  fieldErrors?: Record<string, string>;
  autoFocus?: boolean;
  /**
   * The person filling this in is the person it describes (a student's own
   * profile): offer the browser's autofill. Staff entering someone else get
   * `autoComplete="off"` — the browser had offered the receptionist's own
   * name for every student they registered (DES, docs/04 §14.7).
   */
  ownProfile?: boolean;
}) {
  const tErrors = useTranslations("People.errors");

  return (
    <NamePairFields
      idPrefix={idPrefix}
      values={values}
      error={(field) => fieldErrors?.[field]}
      translateOther={(key) => tErrors(key)}
      autoFocus={autoFocus}
      ownProfile={ownProfile}
    />
  );
}
