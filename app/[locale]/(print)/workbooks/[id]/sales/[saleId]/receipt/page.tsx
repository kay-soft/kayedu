import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

import { getProductText } from "@/components/workbooks/product-text-server";
import { SoldCodesList } from "@/components/center/sold-codes";
import { DetailRow } from "@/components/shared/field";
import { PoweredByKayEdu } from "@/components/shared/kayedu-logo";
import { PrintToolbar } from "@/components/shared/print-toolbar";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { Badge } from "@/components/ui/badge";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { actorNames } from "@/lib/db/payments";
import { scoped } from "@/lib/db/scoped";
import { saleCodes } from "@/lib/db/workbooks";
import { maskCode } from "@/lib/workbook-codes";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { displayName, localDisplayName } from "@/lib/person-name";

/**
 * **A workbook sale's receipt (Y13, D-Y13 item 4; docs/04 §11.44).** One
 * small page (A6): the branch, the workbook, the quantity, the unit price,
 * the total, the method, the buyer, who recorded it and when — every figure
 * from the sale's own frozen snapshots, never the workbook's current price.
 * A voided sale still prints, marked Voided. `workbook.view`, through the
 * windowed scoped read like the sale list: a sale older than the data window
 * is "not found".
 *
 * Z7 (D-Z07 items 3–4): a codes product's sale lists its codes — in full
 * (monospaced, copyable on screen) to `workbook.sell` / `workbook.manage`,
 * masked for anyone else; a voided sale shows none (they went back in stock
 * or were written off as used).
 */
export default async function WorkbookReceiptPage({
  params,
}: {
  params: Promise<{ id: string; saleId: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8"><PickBranchScreen ctx={ctx} /></div>;
  await requirePermission(ctx, "workbook.view");
  const { id, saleId } = await params;

  const sale = await scoped(ctx).workbookSales.findById(saleId);
  if (!sale || sale.workbookId !== id) notFound();

  const isCodes = sale.workbook.kind === "CODE";
  const [t, locale, names, codesBySale] = await Promise.all([
    getProductText(sale.workbook.kind, "receipt"),
    getLocale(),
    actorNames(prisma, ctx.center.id, [sale.recordedBy]),
    isCodes && !sale.voided ? saleCodes(prisma, ctx.center.id, [sale.id]) : Promise.resolve(null),
  ]);
  const codes = (codesBySale?.get(sale.id) ?? []).map((row) => row.code);
  const fullCodes = ctxCan(ctx, "workbook.sell") || ctxCan(ctx, "workbook.manage");
  const timeZone = centreTimeZone(ctx.settings);
  const recorder = names.get(sale.recordedBy);
  const buyer = sale.studentProfile
    ? `${localDisplayName(sale.studentProfile, sale.studentProfile.user, locale)} · ${sale.studentProfile.studentCode}`
    : sale.buyerName ?? t("walkIn");

  const rows: { label: string; value: string }[] = [
    { label: t("workbook"), value: sale.workbook.title },
    { label: t("quantity"), value: formatNumber(sale.quantity, locale) },
    { label: t("unitPrice"), value: formatMoney(sale.unitPriceSnapshot, locale) },
    { label: t("method"), value: sale.methodLabelSnapshot },
    { label: t("buyer"), value: buyer },
    { label: t("recordedBy"), value: recorder ? displayName(recorder, locale) : "—" },
    { label: t("time"), value: formatDateTime(sale.soldAt, locale, timeZone) },
  ];

  return (
    <>
      <style>{`@page { size: A6; margin: 6mm; }`}</style>

      <PrintToolbar
        title={t("title")}
        hint={t("hint")}
        printLabel={t("print")}
        backLabel={t("back")}
        backHref={isCodes ? ROUTES.centerCode(id) : ROUTES.centerWorkbook(id)}
      />

      <div className="mx-auto w-full max-w-md p-4 sm:p-8 print:max-w-none print:p-0">
        <header className="flex flex-col gap-1 border-b border-border pb-3 text-center">
          <p className="text-base font-bold text-text-primary">{branchName(ctx.center, locale)}</p>
          <h2 className="text-sm font-semibold text-text-secondary">{t("title")}</h2>
          {sale.voided ? (
            <Badge variant="danger" className="mx-auto mt-1">
              {t("voided")}
            </Badge>
          ) : null}
        </header>

        <section className="mt-3">
          {rows.map((row) => (
            <DetailRow key={row.label} label={row.label} value={row.value} />
          ))}
        </section>

        {codes.length > 0 ? (
          <section className="mt-4">
            {fullCodes ? (
              <SoldCodesList groups={[{ codes }]} />
            ) : (
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium text-text-primary">{t("codes")}</p>
                <p dir="ltr" className="font-mono text-sm text-text-primary">
                  {codes.map((code) => maskCode(code)).join(" ")}
                </p>
                <p className="text-xs text-text-secondary">{t("codesHidden")}</p>
              </div>
            )}
          </section>
        ) : null}

        <section className="mt-4 flex items-center justify-between gap-4 rounded-xl border-2 border-text-primary px-4 py-3">
          <span className="text-sm font-semibold text-text-primary">{t("total")}</span>
          <span className={`text-xl font-bold tabular-nums text-text-primary ${sale.voided ? "line-through" : ""}`}>
            {formatMoney(sale.amount, locale)}
          </span>
        </section>

        <p className="mt-4 text-center text-xs text-text-secondary" dir="ltr">
          {sale.id.slice(0, 8).toUpperCase()}
        </p>

        {/* Y23 (D-Y23): the small credit in the footer of every printed receipt. */}
        <footer className="mt-3 flex justify-center">
          <PoweredByKayEdu />
        </footer>
      </div>
    </>
  );
}
