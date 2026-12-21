"use client";

import { useState } from "react";
import { BookOpen } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { toAsciiDigits } from "@/lib/digits";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BUY_WORKBOOK_FIELD, workbookPriceField, workbookQuantityField } from "@/lib/validation/workbooks";

/** One workbook a session offers, as the "Bought <title>" row shows it. */
export type WorkbookOffer = {
  id: string;
  title: string;
  /** Piastres per copy, as the page read it — posted back (a moved price is refused). */
  price: number;
  onHand: number;
};

/**
 * The "Bought <title> (EGP x)" rows (Y14, D-Y14 item 2; docs/04 §11.45) under
 * the payment method of the check-in confirm panel and of the roster's Record
 * payment: one row per workbook the session offers, a tick and the copies
 * (1 by default). A workbook with nothing on hand shows **Out of stock** and
 * cannot be ticked. Nothing is written here: the ticked rows travel as form
 * fields with the payment, and the server sells them on the payment's own
 * transaction, re-checking the stock and the price under the workbook's lock.
 * The line under the rows is copies × price only — no share is computed in
 * the browser (rule 3).
 *
 * **AA8 (D-AA8-1, D-AA8-4).** Whoever these rows sell to is on this
 * session's roster, so "Students of this teacher" never stops them here (the
 * server decides anyway); a codes product is never offered at a session.
 */
export function WorkbookPurchaseRows({ offers, idPrefix }: { offers: WorkbookOffer[]; idPrefix: string }) {
  const t = useTranslations("Workbooks.checkIn");
  const locale = useLocale();
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [copies, setCopies] = useState<Record<string, string>>({});

  if (offers.length === 0) return null;

  const quantityOf = (id: string) => {
    const value = Number(toAsciiDigits(copies[id] ?? "1"));
    return Number.isInteger(value) && value > 0 ? value : null;
  };
  const total = offers.reduce((sum, offer) => {
    if (!ticked[offer.id]) return sum;
    const quantity = quantityOf(offer.id);
    return quantity === null ? sum : sum + offer.price * quantity;
  }, 0);

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-text-secondary">
        <BookOpen className="size-3.5" aria-hidden />
        {t("legend")}
      </legend>
      {offers.map((offer) => {
        const out = offer.onHand < 1;
        const checked = Boolean(ticked[offer.id]) && !out;
        const boxId = `${idPrefix}-wb-${offer.id}`;
        const qtyId = `${idPrefix}-wbq-${offer.id}`;
        return (
          <div
            key={offer.id}
            className={cn("flex flex-col rounded-lg border px-3 py-1.5", checked ? "border-brand/40 bg-brand/5" : "border-border")}
          >
          <div className="flex min-h-11 items-center gap-3 md:min-h-10">
            {checked ? (
              <>
                <input type="hidden" name={BUY_WORKBOOK_FIELD} value={offer.id} />
                <input type="hidden" name={workbookPriceField(offer.id)} value={String(offer.price)} />
              </>
            ) : null}
            <Checkbox
              id={boxId}
              checked={checked}
              disabled={out}
              onCheckedChange={(next) => setTicked((current) => ({ ...current, [offer.id]: Boolean(next) }))}
            />
            <label htmlFor={boxId} className={cn("min-w-0 flex-1 cursor-pointer py-1", out && "cursor-default")}>
              <span className="block text-sm break-words text-text-primary">
                {t("bought", { title: offer.title, price: formatMoney(offer.price, locale) })}
              </span>
              <span className={cn("block text-xs", out ? "font-medium text-danger-fg" : "text-text-muted")}>
                {out ? t("outOfStock") : t("onHand", { onHand: formatNumber(offer.onHand, locale) })}
              </span>
            </label>
            {checked ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <label htmlFor={qtyId} className="text-xs text-text-secondary">
                  {t("copies")}
                </label>
                <Input
                  id={qtyId}
                  name={workbookQuantityField(offer.id)}
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  autoComplete="off"
                  value={copies[offer.id] ?? "1"}
                  onChange={(event) => setCopies((current) => ({ ...current, [offer.id]: event.target.value }))}
                  className="h-11 w-14 text-center md:h-10"
                />
              </div>
            ) : null}
          </div>
          </div>
        );
      })}
      {total > 0 ? (
        <p className="flex items-baseline justify-between gap-3 rounded-lg bg-surface px-3 py-2 text-sm">
          <span className="text-text-secondary">{t("total")}</span>
          <span className="font-semibold tabular-nums text-text-primary">{formatMoney(total, locale)}</span>
        </p>
      ) : null}
      <p className="text-xs text-text-muted">{t("separateRecord")}</p>
    </fieldset>
  );
}

/**
 * What a check-in or payment answer says about its workbooks, in words: the
 * line naming what was sold, and one line per ticked workbook that had run
 * out (nothing was sold for it; the rest was recorded).
 */
export function useWorkbookOutcomeText() {
  const t = useTranslations("Workbooks.checkIn");
  const locale = useLocale();
  return (result: {
    workbooksSold?: { title: string; quantity: number }[];
    workbooksOutOfStock?: { title: string; onHand: number }[];
  }) => ({
    sold:
      result.workbooksSold && result.workbooksSold.length > 0
        ? t("soldLine", {
            list: result.workbooksSold
              .map((row) => t("soldItem", { title: row.title, quantity: formatNumber(row.quantity, locale) }))
              .join(t("listSeparator")),
          })
        : null,
    outOfStock: (result.workbooksOutOfStock ?? []).map((row) =>
      t("notSold", { title: row.title, onHand: formatNumber(row.onHand, locale) }),
    ),
  });
}
