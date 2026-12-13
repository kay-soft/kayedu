"use client";

import { useState } from "react";
import { BookOpen } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { toAsciiDigits } from "@/lib/digits";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  BUY_WORKBOOK_FIELD,
  workbookAnywayField,
  workbookPriceField,
  workbookQuantityField,
  type WorkbookBuyerRuleValue,
} from "@/lib/validation/workbooks";

/** One workbook a session offers, as the "Bought <title>" row shows it. */
export type WorkbookOffer = {
  id: string;
  title: string;
  /** Piastres per copy, as the page read it — posted back (a moved price is refused). */
  price: number;
  onHand: number;
  /** Z6 (D-Z06 item 4) — who may buy it. */
  buyerRule: WorkbookBuyerRuleValue;
  /** The workbook's class, named for the warning (null: attached to sessions only). */
  className: string | null;
  /** Attached to this very session: everyone checking in here counts as the class's. */
  thisSession: boolean;
  /** The class's students (profile ids) when the rule is not Anyone. */
  classBuyers: string[] | null;
  /** Z7 (D-Z07 item 5) — a workbook, or a codes product (one code per copy). */
  kind: "WORKBOOK" | "CODE";
};

/**
 * Whether the buyer counts as one of the workbook's class's students on this
 * screen (D-Z06 item 4): the rule is Anyone, the workbook is attached to this
 * session (the check-in puts them on its roster), they are joining the
 * session's class now ("Enrol in the class"), or they are already the
 * class's. The server decides under the lock; this only warns first.
 */
function inClass(offer: WorkbookOffer, buyerId: string | null, joiningClass: boolean): boolean {
  if (offer.buyerRule === "ANYONE" || offer.thisSession || joiningClass) return true;
  return buyerId !== null && (offer.classBuyers ?? []).includes(buyerId);
}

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
 * **Z6 (D-Z06 item 4).** For a buyer outside the workbook's class, a
 * "This class's students only" workbook is shown but can't be ticked
 * ("Only for students of <class>"), and a "This class's students (warn)" one
 * says "Not a student of <class>" once ticked and needs **Sell anyway**
 * ticked too — without it the server refuses the confirm (`notClassStudent`)
 * and nothing is recorded.
 *
 * **Z7 (D-Z07 item 5).** A codes product is a row like a workbook's ("Bought
 * code: <title>", codes left, a count of codes); the codes it sells come
 * back in the answer and show once in the panel's confirmation
 * (`SoldCodesList`).
 */
export function WorkbookPurchaseRows({
  offers,
  idPrefix,
  buyerId = null,
  joiningClass = false,
}: {
  offers: WorkbookOffer[];
  idPrefix: string;
  /** The student the rows are for (their profile id). */
  buyerId?: string | null;
  /** The confirm also enrols them in the session's class ("Enrol in the class"). */
  joiningClass?: boolean;
}) {
  const t = useTranslations("Workbooks.checkIn");
  const locale = useLocale();
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [copies, setCopies] = useState<Record<string, string>>({});
  const [anyway, setAnyway] = useState<Record<string, boolean>>({});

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
        const outside = !inClass(offer, buyerId, joiningClass);
        const blocked = outside && offer.buyerRule === "CLASS_ONLY";
        const checked = Boolean(ticked[offer.id]) && !out && !blocked;
        const warn = checked && outside && offer.buyerRule === "CLASS_WARN";
        const boxId = `${idPrefix}-wb-${offer.id}`;
        const qtyId = `${idPrefix}-wbq-${offer.id}`;
        const anywayId = `${idPrefix}-wba-${offer.id}`;
        const klass = offer.className ?? t("thisWorkbooksClass");
        return (
          <div
            key={offer.id}
            className={cn(
              "flex flex-col rounded-lg border px-3 py-1.5",
              warn ? "border-warning/50 bg-warning-bg" : checked ? "border-brand/40 bg-brand/5" : "border-border",
            )}
          >
          <div className="flex min-h-11 items-center gap-3 md:min-h-10">
            {checked ? (
              <>
                <input type="hidden" name={BUY_WORKBOOK_FIELD} value={offer.id} />
                <input type="hidden" name={workbookPriceField(offer.id)} value={String(offer.price)} />
                {warn && anyway[offer.id] ? <input type="hidden" name={workbookAnywayField(offer.id)} value="on" /> : null}
              </>
            ) : null}
            <Checkbox
              id={boxId}
              checked={checked}
              disabled={out || blocked}
              onCheckedChange={(next) => setTicked((current) => ({ ...current, [offer.id]: Boolean(next) }))}
            />
            <label htmlFor={boxId} className={cn("min-w-0 flex-1 cursor-pointer py-1", (out || blocked) && "cursor-default")}>
              <span className="block text-sm break-words text-text-primary">
                {t(offer.kind === "CODE" ? "boughtCode" : "bought", { title: offer.title, price: formatMoney(offer.price, locale) })}
              </span>
              <span
                className={cn(
                  "block text-xs",
                  out ? "font-medium text-danger-fg" : blocked ? "font-medium text-text-secondary" : "text-text-muted",
                )}
              >
                {out
                  ? t("outOfStock")
                  : blocked
                    ? t("onlyClass", { class: klass })
                    : t(offer.kind === "CODE" ? "codesOnHand" : "onHand", { onHand: formatNumber(offer.onHand, locale) })}
              </span>
            </label>
            {checked ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <label htmlFor={qtyId} className="text-xs text-text-secondary">
                  {offer.kind === "CODE" ? t("codes") : t("copies")}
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
          {warn ? (
            <div className="flex flex-col gap-1 border-t border-warning/40 pt-1.5 pb-1">
              <p className="text-xs font-medium text-warning-fg">{t("notClassStudent", { class: klass })}</p>
              <label htmlFor={anywayId} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-primary md:min-h-10">
                <Checkbox
                  id={anywayId}
                  checked={Boolean(anyway[offer.id])}
                  onCheckedChange={(next) => setAnyway((current) => ({ ...current, [offer.id]: Boolean(next) }))}
                />
                {t("sellAnyway")}
              </label>
            </div>
          ) : null}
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
    workbooksSold?: { title: string; quantity: number; codes?: string[] }[];
    workbooksOutOfStock?: { title: string; onHand: number }[];
  }) => ({
    // Z7 — the codes each codes product handed out, shown once to the seller.
    codes: (result.workbooksSold ?? []).flatMap((row) =>
      row.codes && row.codes.length > 0 ? [{ title: row.title, codes: row.codes }] : [],
    ),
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
