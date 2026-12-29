"use client";

import type { ShareType } from "@prisma/client";
import { useLocale, useTranslations } from "next-intl";

import { Field, FieldGrid } from "@/components/shared/field";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { formatMoney } from "@/lib/format";
import { MAX_PRICE_PIASTRES, centerCutError, parseEgpToPiastres, splitShare } from "@/lib/money";

/** What one payment buys: a session, a copy of a workbook, a code card. */
export type CutUnit = "session" | "copy" | "card";

/** A typed price or cut in piastres (or the percent itself), or null when it is not one yet. */
const priceOf = (typed: string) => parseEgpToPiastres(typed === "" ? "0" : typed, MAX_PRICE_PIASTRES);
const cutOf = (type: ShareType, typed: string) =>
  type === "FIXED"
    ? parseEgpToPiastres(typed, MAX_PRICE_PIASTRES)
    : typed.trim() !== "" && Number.isInteger(Number(typed))
      ? Number(typed)
      : null;

/** EGP 100 and 20 — what the example starts from while nothing is typed. */
const SAMPLE_PRICE = 10_000;
const SAMPLE_CUT: Record<ShareType, number> = { FIXED: 2_000, PERCENTAGE: 20 };

/**
 * Who gets what of one payment, in a sentence that follows what is typed (BUG4,
 * note 19): "Student pays 100. Branch 20, teacher 80." Until a price or a cut is
 * typed it stands in with a sample and says "For example". It only reads the
 * server's own split (`lib/money.ts`); a cut the server would refuse shows
 * nothing here — its field says why.
 */
export function CutExample({
  price,
  type,
  value,
  unit = "session",
}: {
  /** As typed; null when the price is not on this form. */
  price: string | null;
  type: ShareType;
  value: string;
  unit?: CutUnit;
}) {
  const t = useTranslations("Cut");
  const locale = useLocale();
  const typedPrice = price === null ? 0 : priceOf(price);
  const typedCut = value.trim() === "" ? SAMPLE_CUT[type] : cutOf(type, value);
  if (typedPrice === null || typedCut === null) return null;
  // With no price yet, a fixed amount above the sample still needs a price it fits in.
  const shownPrice = typedPrice > 0 ? typedPrice : type === "FIXED" ? Math.max(SAMPLE_PRICE, typedCut * 2) : SAMPLE_PRICE;
  if (centerCutError(shownPrice, type, typedCut)) return null;
  const split = splitShare(shownPrice, type, typedCut);
  const live = typedPrice > 0 && value.trim() !== "";
  return (
    <p className="rounded-lg bg-surface-subtle px-3 py-2 text-sm text-text-secondary tabular-nums" aria-live="polite">
      {t(live ? "example" : "exampleSample", {
        unit,
        price: formatMoney(shownPrice, locale),
        branch: formatMoney(split.centerShare, locale),
        teacher: formatMoney(split.teacherShare, locale),
      })}
    </p>
  );
}

/**
 * **The one control that sets a branch's cut** (BUG4, note 19): "The branch's
 * part of each student's payment", as an amount or a percent, side by side
 * under one label. Every form that sets a cut uses it, so the words are the same
 * everywhere. It changes no rule: the parent owns the two values, posts them
 * under the names its schema reads, and the server splits the money.
 */
export function CutField({
  idPrefix,
  typeName = "centerShareType",
  valueName = "shareValue",
  type,
  onTypeChange,
  value,
  onValueChange,
  unit = "session",
  hint,
  error,
  optional,
  required,
  disabled,
  className,
}: {
  idPrefix: string;
  /** The names posted; undefined posts nothing (an unchanged cut). */
  typeName?: string | null;
  valueName?: string | null;
  type: ShareType;
  onTypeChange: (type: ShareType) => void;
  value: string;
  onValueChange: (value: string) => void;
  unit?: CutUnit;
  hint?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const t = useTranslations("Cut");
  return (
    <Field id={`${idPrefix}-shareValue`} label={t("part", { unit })} hint={hint} error={error} optional={optional} className={className}>
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
        <Select
          id={`${idPrefix}-shareType`}
          aria-label={t("type")}
          name={typeName ?? undefined}
          value={type}
          onValueChange={(next) => onTypeChange(next === "PERCENTAGE" ? "PERCENTAGE" : "FIXED")}
          disabled={disabled}
        >
          <option value="FIXED">{t("fixed")}</option>
          <option value="PERCENTAGE">{t("percent")}</option>
        </Select>
        <MoneyInput
          id={`${idPrefix}-shareValue`}
          name={valueName ?? undefined}
          {...(type === "FIXED" ? {} : { step: 1, max: 100 })}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          aria-describedby={[error ? `${idPrefix}-shareValue-error` : null, hint ? `${idPrefix}-shareValue-hint` : null].filter(Boolean).join(" ") || undefined}
          aria-invalid={error ? true : undefined}
          required={required}
          disabled={disabled}
        />
      </div>
    </Field>
  );
}

/** A price beside the branch's part of it, and the example under both. */
export function PriceAndCutFields({
  price,
  cut,
  priceValue,
  exampleUnit = "session",
}: {
  /** The price's own `Field`. */
  price: React.ReactNode;
  cut: Omit<React.ComponentProps<typeof CutField>, "className" | "unit">;
  /** What is typed in the price; null when this form has none. */
  priceValue: string | null;
  exampleUnit?: CutUnit;
}) {
  return (
    <div className="flex flex-col gap-3">
      <FieldGrid>
        {price}
        <CutField {...cut} unit={exampleUnit} />
      </FieldGrid>
      <CutExample price={priceValue} type={cut.type} value={cut.value} unit={exampleUnit} />
    </div>
  );
}
