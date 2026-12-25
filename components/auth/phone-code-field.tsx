"use client";

import { useTranslations } from "next-intl";

import { Field } from "@/components/shared/field";
import { Input } from "@/components/ui/input";
import { PHONE_CODE } from "@/lib/phone-code/rules";

/** The six digits of a WhatsApp code (GO2). Digits run left to right in both languages; a phone offers the code it just received. */
export function PhoneCodeField({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: string;
  onChange: (code: string) => void;
  error?: string;
}) {
  const t = useTranslations("PhoneCode");
  return (
    <Field id={id} label={t("code")} hint={t("codeHint", { minutes: PHONE_CODE.minutes })} error={error}>
      <Input
        id={id}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        dir="ltr"
        maxLength={12}
        className="text-center text-lg tracking-widest tabular-nums"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        required
        aria-invalid={error ? true : undefined}
      />
    </Field>
  );
}
