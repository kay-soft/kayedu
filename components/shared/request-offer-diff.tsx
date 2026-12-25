import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { OfferRow, OfferView } from "@/lib/request-offer-view";
import { cn } from "@/lib/utils";

/**
 * AA14 (U4, docs/04 §18) — the two versions of a teacher's request, field by
 * field: what they asked for beside what the branch offers, a changed field in
 * amber with a "Changed" badge (never colour alone). Three columns from `sm`;
 * on a phone each field is its own block with the two versions side by side.
 * Drawn for the teacher who answers and for the branch that waits, by `reader`.
 */
export function RequestOfferDiff({
  rows,
  money,
  reader,
  changedOnly,
}: {
  rows: OfferRow[];
  money?: OfferView["money"];
  reader: "teacher" | "branch";
  /** A card in a list: only what differs. */
  changedOnly?: boolean;
}) {
  const t = useTranslations("RequestOffers");
  const shown = changedOnly ? rows.filter((row) => row.changed) : rows;
  const asked = t(reader === "teacher" ? "youAsked" : "theyAsked");
  const offered = t(reader === "teacher" ? "branchOffers" : "yourVersion");

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="table" aria-label={t("tableLabel")} className="overflow-hidden rounded-xl border border-border">
        <div role="row" className="hidden grid-cols-[9rem_1fr_1fr] gap-3 bg-surface-subtle px-3 py-2 text-xs font-medium text-text-secondary sm:grid">
          <span role="columnheader">{t("field")}</span>
          <span role="columnheader">{asked}</span>
          <span role="columnheader">{offered}</span>
        </div>
        {shown.map((row) => (
          <div
            key={row.field}
            role="row"
            className={cn(
              "grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border px-3 py-2.5 text-sm first:border-t-0 sm:grid-cols-[9rem_1fr_1fr]",
              row.changed && "bg-warning-bg",
            )}
          >
            <span role="rowheader" className="col-span-2 flex flex-wrap items-center gap-2 font-medium text-text-primary sm:col-span-1">
              {t(`fields.${row.field}`)}
              {row.changed ? <Badge variant="warning">{t("changed")}</Badge> : null}
            </span>
            <span role="cell" className="min-w-0 break-words text-text-secondary">
              <span className="block text-xs text-text-muted sm:hidden">{asked}</span>
              {row.asked}
            </span>
            <span role="cell" className={cn("min-w-0 break-words text-text-primary", row.changed && "font-semibold")}>
              <span className="block text-xs font-normal text-text-muted sm:hidden">{offered}</span>
              {row.offered}
            </span>
          </div>
        ))}
      </div>
      {money ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-subtle px-3 py-2 text-sm tabular-nums text-text-primary">
          <span>{t("moneyPrice", { price: money.price })}</span>
          <ArrowRight className="size-4 shrink-0 text-text-muted rtl:rotate-180" aria-hidden />
          <span>{t("moneyBranch", { amount: money.branch })}</span>
          <ArrowRight className="size-4 shrink-0 text-text-muted rtl:rotate-180" aria-hidden />
          <span className="font-semibold">
            {t(reader === "teacher" ? "moneyYou" : "moneyTeacher", { amount: money.teacher })}
          </span>
        </p>
      ) : null}
    </div>
  );
}
