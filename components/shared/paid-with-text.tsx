import { Fragment } from "react";
import { useLocale, useTranslations } from "next-intl";

import { formatMoney } from "@/lib/format";

/** One frozen part of a payout, as a reader gets it. */
export type PaidWithPartView = { methodLabelSnapshot: string; amount: number };

/**
 * How a payout was paid, in words (BUG1, docs/04 §11.43): one method is its
 * name alone (the amount stands beside it already), several are
 * "Cash EGP 10,000.00 + InstaPay EGP 20,000.00", and none is "Not recorded",
 * never a guess. The names are the ones frozen on the payout. Each part is its
 * own `bdi`, so a Latin name does not reorder the figures of an Arabic line.
 */
export function PaidWithText({ parts }: { parts: readonly PaidWithPartView[] }) {
  const t = useTranslations("PaidWith");
  const locale = useLocale();
  if (parts.length === 0) return <>{t("notRecorded")}</>;
  if (parts.length === 1) return <bdi>{parts[0].methodLabelSnapshot}</bdi>;
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={part.methodLabelSnapshot}>
          {index > 0 ? t("separator") : null}
          <bdi className="tabular-nums">
            {t("part", { method: part.methodLabelSnapshot, amount: formatMoney(part.amount, locale) })}
          </bdi>
        </Fragment>
      ))}
    </>
  );
}
