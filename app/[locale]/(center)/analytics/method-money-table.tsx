import { getTranslations } from "next-intl/server";
import { CreditCard } from "lucide-react";

import { EmptyState } from "@/components/shared/empty-state";
import { ListHeader } from "@/components/shared/list-header";
import { formatMoney } from "@/lib/format";
import { METHOD_FLOWS_IN, METHOD_FLOWS_OUT, type MethodFigures, type MethodFlow, type MethodMoney } from "@/lib/method-money";
import { cn } from "@/lib/utils";

const COLUMNS = "md:grid-cols-[minmax(0,1fr)_repeat(2,minmax(13rem,auto))_minmax(8.5rem,auto)]";

/**
 * **Money by payment method** (BUG1, docs/04 §14.4): one row per method with
 * what came in, what went out and what is left, then the total. Under each sum
 * is what it is made of, so the total's lines read against the cards above them
 * (sessions less refunds is Collected). Below `md` each method is a card. Money
 * is never coloured (§11.9): a method that paid out more than it took in shows
 * its minus sign.
 */
export async function MethodMoneyTable({ money, locale }: { money: MethodMoney; locale: string }) {
  const t = await getTranslations("Analytics.byMethod");
  const tPaidWith = await getTranslations("PaidWith");
  if (money.rows.length === 0) {
    return <EmptyState compact icon={<CreditCard />} title={t("empty")} description={t("emptyHint")} />;
  }
  const amount = (value: number) => formatMoney(value, locale, { fixed: true });

  const side = (label: string, sum: number, flows: readonly MethodFlow[], row: MethodFigures) => (
    <div className="flex min-w-0 flex-col gap-0.5 md:text-end">
      <dt className="text-xs text-text-secondary md:sr-only">{label}</dt>
      <dd className="text-sm font-medium whitespace-nowrap tabular-nums text-text-primary">{amount(sum)}</dd>
      {flows
        .filter((flow) => row[flow] !== 0)
        .map((flow) => (
          <dd key={flow} className="flex justify-between gap-3 text-xs text-text-secondary md:justify-end">
            <span className="min-w-0 break-words">{t(flow)}</span>
            <span className="whitespace-nowrap tabular-nums">{amount(row[flow])}</span>
          </dd>
        ))}
    </div>
  );
  const line = (key: string, name: React.ReactNode, row: MethodFigures, isTotal = false) => (
    <li
      key={key}
      data-method-total={isTotal || undefined}
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border p-3",
        "md:grid md:items-start md:gap-4 md:rounded-none md:border-0 md:border-b md:px-2 md:py-3",
        isTotal && "bg-surface-subtle md:border-b-0",
        COLUMNS,
      )}
    >
      <span className={cn("min-w-0 text-sm break-words text-text-primary", isTotal ? "font-semibold" : "font-medium")}>{name}</span>
      <dl className="flex flex-col gap-3 md:contents">
        {side(t("columns.in"), row.in, METHOD_FLOWS_IN, row)}
        {side(t("columns.out"), row.out, METHOD_FLOWS_OUT, row)}
        <div className="flex min-w-0 flex-col gap-0.5 md:text-end">
          <dt className="text-xs text-text-secondary md:sr-only">{t("columns.left")}</dt>
          <dd className="text-sm font-semibold whitespace-nowrap tabular-nums text-text-primary">{amount(row.left)}</dd>
        </div>
      </dl>
    </li>
  );

  return (
    <ul data-money-by-method className="flex flex-col gap-3 md:gap-0">
      <ListHeader className={cn("md:grid md:gap-4", COLUMNS)}>
        <span>{t("columns.method")}</span>
        <span className="text-end">{t("columns.in")}</span>
        <span className="text-end">{t("columns.out")}</span>
        <span className="text-end">{t("columns.left")}</span>
      </ListHeader>
      {money.rows.map((row) =>
        line(
          row.label ?? "",
          row.label === null ? (
            <>
              {tPaidWith("notRecorded")}
              <span className="block text-xs font-normal text-text-secondary">{t("notRecordedHint")}</span>
            </>
          ) : (
            <bdi>{row.label}</bdi>
          ),
          row,
        ),
      )}
      {line("total", t("total"), money.total, true)}
    </ul>
  );
}
