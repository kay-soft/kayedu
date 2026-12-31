"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { FormMessage } from "@/components/shared/form-message";
import { Radio } from "@/components/ui/radio";

export type WhoseNumberKey = "question" | "sameStudent" | "sameStudentHint" | "wrongPerson" | "wrongPersonHint" | "pickOne";

/**
 * "Whose is the new number?" (GO3, D-GO3-5) — the two answers, each saying what
 * it does, posted as `phoneChange`. Shown under the phone once the server
 * answered `askWhose`: on a branch's student page and, since BUG8, on a
 * workspace's. `text` (ADD7): a teacher's own contact has its own words — every new number is
 * asked about there, and they say when "Wrong person" reaches the branch.
 */
export function WhoseNumber({ text }: { text?: (key: WhoseNumberKey) => string }) {
  const tBranch = useTranslations("Students.phoneChange");
  const t = text ?? tBranch;
  const [choice, setChoice] = useState<"sameStudent" | "wrongPerson" | null>(null);

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-text-primary">{t("question")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {(["sameStudent", "wrongPerson"] as const).map((answer) => (
          <label
            key={answer}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface p-3 transition-ui hover:border-border-strong hover:bg-surface-hover has-checked:border-brand has-checked:bg-brand/5"
          >
            <Radio
              name="phoneChange"
              value={answer}
              checked={choice === answer}
              onChange={() => setChoice(answer)}
              className="mt-0.5 size-4 shrink-0 accent-brand"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium text-text-primary">{t(answer)}</span>
              <span className="text-xs text-text-secondary">{t(`${answer}Hint` as const)}</span>
            </span>
          </label>
        ))}
      </div>
      <FormMessage tone="warning">{t("pickOne")}</FormMessage>
    </fieldset>
  );
}
