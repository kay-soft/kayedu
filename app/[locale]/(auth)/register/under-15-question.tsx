"use client";

import { useTranslations } from "next-intl";

import { FieldError, FormMessage } from "@/components/shared/form-message";
import { Radio } from "@/components/ui/radio";

export type Under15Answer = "yes" | "no";

/**
 * "Are you under 15?" (GO1, D-GO1-6) — asked of a student only, one tap, no
 * birth date. Yes shows what to do next; it blocks nothing.
 */
export function Under15Question({
  value,
  onChange,
  error,
}: {
  value: Under15Answer | null;
  onChange: (value: Under15Answer) => void;
  error?: string;
}) {
  const t = useTranslations("Auth.register.under15");
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={error ? "under15-error" : undefined}>
      <legend className="mb-1 text-sm font-medium text-text-primary">{t("legend")}</legend>
      <div className="grid grid-cols-2 gap-2">
        {(["yes", "no"] as const).map((answer) => (
          <label
            key={answer}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border bg-surface px-3 text-sm font-medium text-text-primary transition-ui hover:border-border-strong hover:bg-surface-hover has-checked:border-brand has-checked:bg-brand/5"
          >
            <Radio
              name="under15"
              value={answer}
              checked={value === answer}
              onChange={() => onChange(answer)}
              className="size-4 shrink-0 accent-brand"
              required
            />
            {t(answer)}
          </label>
        ))}
      </div>
      {error ? <FieldError id="under15-error">{error}</FieldError> : null}
      {value === "yes" ? <FormMessage tone="info">{t("ask")}</FormMessage> : null}
    </fieldset>
  );
}
