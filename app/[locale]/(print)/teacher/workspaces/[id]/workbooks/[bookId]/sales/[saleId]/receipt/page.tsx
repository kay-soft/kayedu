import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

import { getProductText } from "@/components/workbooks/product-text-server";
import { SoldCodesList } from "@/components/center/sold-codes";
import { DetailRow } from "@/components/shared/field";
import { PoweredByKayEdu } from "@/components/shared/kayedu-logo";
import { PrintToolbar } from "@/components/shared/print-toolbar";
import { Badge } from "@/components/ui/badge";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { actorNames } from "@/lib/db/payments";
import { scoped } from "@/lib/db/scoped";
import { saleCodes } from "@/lib/db/workbooks";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { displayName, localDisplayName } from "@/lib/person-name";

/**
 * **A workspace sale's receipt (Z8, D-Z08 item 2).** The branch receipt
 * (Y13, D-Y13 item 4) for a premium teacher's own sale in their PERSONAL
 * workspace: the workspace's name, the product, the copies, the unit price,
 * the total, the method (the hidden Cash), the buyer, who recorded it and
 * when — every figure from the sale's frozen snapshots. The owner only
 * (`getWorkspaceContext`; anyone else, an assistant too, is not-found),
 * through the windowed scoped read. A codes sale lists its codes in full —
 * the owner sold them (D-Z07 item 4); a voided sale shows none.
 */
export default async function WorkspaceWorkbookReceiptPage({
  params,
}: {
  params: Promise<{ id: string; bookId: string; saleId: string }>;
}) {
  const { id, bookId, saleId } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();

  const sale = await scoped(ctx).workbookSales.findById(saleId);
  if (!sale || sale.workbookId !== bookId) notFound();

  const isCodes = sale.workbook.kind === "CODE";
  const [t, locale, names, codesBySale] = await Promise.all([
    getProductText(sale.workbook.kind, "receipt"),
    getLocale(),
    actorNames(prisma, ctx.center.id, [sale.recordedBy]),
    isCodes && !sale.voided ? saleCodes(prisma, ctx.center.id, [sale.id]) : Promise.resolve(null),
  ]);
  const codes = (codesBySale?.get(sale.id) ?? []).map((row) => row.code);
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
        backHref={isCodes ? ROUTES.teacherWorkspaceCode(ctx.center.id, bookId) : ROUTES.teacherWorkspaceWorkbook(ctx.center.id, bookId)}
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
            <SoldCodesList groups={[{ codes }]} />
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

        <footer className="mt-3 flex justify-center">
          <PoweredByKayEdu />
        </footer>
      </div>
    </>
  );
}
