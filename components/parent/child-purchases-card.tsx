import { getLocale, getTranslations } from "next-intl/server";
import { ShoppingBag } from "lucide-react";

import { CappedList } from "@/components/shared/capped-list";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ChildPurchase } from "@/lib/db/child-money";
import { formatDateTime, formatMoney } from "@/lib/format";

/**
 * "Purchases" on the parent's page (AA14, A2, D-AA14-22): the workbooks and
 * code cards bought for the selected child, at every branch and workspace they
 * study at — title, quantity, amount, date and place. Read-only.
 */
export async function ChildPurchasesCard({
  childName,
  purchases,
}: {
  childName: string;
  /** Newest first, each with its place and that place's timezone. */
  purchases: (ChildPurchase & { place: string; zone: string })[];
}) {
  const [t, locale] = await Promise.all([getTranslations("ParentPortal"), getLocale()]);
  return (
    <Card id="purchases" className="2xl:col-span-2">
      <CardHeader>
        <CardTitle>{t("purchases.title")}</CardTitle>
        <CardDescription>{t("purchases.description", { child: childName })}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {purchases.length === 0 ? (
          <EmptyState compact icon={<ShoppingBag />} title={t("purchases.empty")} description={t("purchases.emptyHint")} />
        ) : (
          <CappedList
            items={purchases}
            moreLabel={(hidden) => t("purchases.more", { count: hidden })}
            render={(row) => (
              <div
                key={row.id}
                className="flex flex-col gap-2 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold break-words text-text-primary" dir="auto">
                    {row.title}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                    <span>{t(row.kind === "CODE" ? "purchases.codes" : "purchases.copies", { count: row.quantity })}</span>
                    <span>{formatDateTime(row.soldAt, locale, row.zone)}</span>
                    <span>{row.place}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  {row.voided ? <Badge variant="neutral">{t("money.voidedBadge")}</Badge> : null}
                  <span className="text-sm font-medium tabular-nums text-text-primary">{formatMoney(row.amount, locale)}</span>
                </div>
              </div>
            )}
          />
        )}
      </CardContent>
    </Card>
  );
}
