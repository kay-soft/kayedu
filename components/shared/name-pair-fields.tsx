"use client";

import { useTranslations } from "next-intl";

import { Field } from "@/components/shared/field";
import { Input } from "@/components/ui/input";
import { PERSON_NAME_MAX_LENGTH } from "@/lib/validation/person-name";

/**
 * A person's name in English and in Arabic (Z12, D-Z12; docs/04 §5 "The name
 * pair") — the one block every form that types a name uses: register,
 * account, add/edit student and teacher, the class dialog's new teacher, a
 * drop-in, workspace students, the admin's profile edit, a parent's name.
 *
 * **English first, in every locale (AA1, D-AA1):** First name (English), Last
 * name (English), First name (Arabic), Last name (Arabic) — the order they are
 * read, tabbed through and, on a phone, stacked in. From 22rem of its own
 * container each Arabic field sits beside its English twin (the grid fills by
 * column; from 60rem all four share one row), and every label says its language. The English inputs are `dir="ltr" lang="en"`, the Arabic ones `dir="rtl" lang="ar"`,
 * whatever the page's direction, so each name is typed in its own direction.
 * Validated by `lib/validation/person-name.ts` on the client (the form's
 * `useKeptForm` / `useClientValidation`) and on the server alike; `error`
 * hands back a raw message key, translated here under `PersonName.errors`
 * (falling back to the form's own translation when the key is not a name key).
 */
export type NamePairValues = {
  firstName?: string | null;
  lastName?: string | null;
  firstNameAr?: string | null;
  lastNameAr?: string | null;
};

type NameField = "firstName" | "lastName" | "firstNameAr" | "lastNameAr";

const PARENT_FIELD: Record<NameField, string> = {
  firstName: "parentFirstName",
  lastName: "parentLastName",
  firstNameAr: "parentFirstNameAr",
  lastNameAr: "parentLastNameAr",
};

export function NamePairFields({
  idPrefix,
  values,
  error,
  translateOther,
  autoFocus,
  ownProfile,
  parent,
  optional,
  hint,
}: {
  idPrefix: string;
  values?: NamePairValues;
  /** The raw message key for a field (by its posted name), or undefined. */
  error?: (field: string) => string | undefined;
  /** Translates a key that is not one of the name keys (the form's own namespace). */
  translateOther?: (key: string) => string;
  autoFocus?: boolean;
  /** The person typing is the person named: offer the browser's autofill. */
  ownProfile?: boolean;
  /** The parent's contact name: posts `parentFirstName`, `parentFirstNameAr`, … */
  parent?: boolean;
  /**
   * Optional as a whole (a parent's contact name) — all four once any is
   * typed. Conditionally required, so no "(optional)" tag (docs/04 §5): the
   * `hint` says the rule instead.
   */
  optional?: boolean;
  /** A line under the block (e.g. "Both are needed once either is typed"). */
  hint?: string;
}) {
  const t = useTranslations("PersonName");

  const posted = (field: NameField) => (parent ? PARENT_FIELD[field] : field);
  const message = (field: NameField): string | undefined => {
    const key = error?.(posted(field));
    if (!key) return undefined;
    if (t.has(`errors.${key}`)) return t(`errors.${key}`);
    return translateOther ? translateOther(key) : t("errors.invalid");
  };

  const input = (field: NameField, script: "en" | "ar", focus: boolean) => {
    const id = `${idPrefix}-${posted(field)}`;
    const isFirst = field === "firstName" || field === "firstNameAr";
    const autoComplete = !ownProfile || parent ? "off" : script === "en" ? (isFirst ? "given-name" : "family-name") : "off";
    return (
      <Field
        key={field}
        id={id}
        label={t(`${script}.${isFirst ? "firstName" : "lastName"}`)}
        error={message(field)}
      >
        <Input
          id={id}
          name={posted(field)}
          dir={script === "en" ? "ltr" : "rtl"}
          lang={script}
          autoComplete={autoComplete}
          defaultValue={values?.[field] ?? ""}
          maxLength={PERSON_NAME_MAX_LENGTH}
          required={!optional}
          autoFocus={focus}
          placeholder={t(`${script}.${isFirst ? "firstPlaceholder" : "lastPlaceholder"}`)}
          aria-invalid={message(field) ? true : undefined}
        />
      </Field>
    );
  };

  const fields = (
    <div className="@container min-w-0">
      <div className="grid items-start gap-3 @min-[22rem]:grid-flow-col @min-[22rem]:grid-cols-2 @min-[22rem]:grid-rows-[auto_auto] @min-[60rem]:grid-flow-row @min-[60rem]:grid-cols-4 @min-[60rem]:grid-rows-none">
        {input("firstName", "en", Boolean(autoFocus))}
        {input("lastName", "en", false)}
        {input("firstNameAr", "ar", false)}
        {input("lastNameAr", "ar", false)}
      </div>
    </div>
  );
  const hintLine = hint ? <p className="text-xs text-text-secondary">{hint}</p> : null;

  // The labels name the language but not whose name it is, so a parent's block says so.
  if (parent) {
    return (
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold text-text-primary">{t("parentLegend")}</legend>
        {fields}
        {hintLine}
      </fieldset>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {fields}
      {hintLine}
    </div>
  );
}
