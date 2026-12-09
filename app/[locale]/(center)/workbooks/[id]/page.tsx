import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { NotebookText, Printer } from "lucide-react";

import {
  DeleteWorkbookButton,
  PayTeacherButton,
  SellButton,
  StockButton,
  VoidSaleButton,
  WorkbookFormButton,
} from "@/app/[locale]/(center)/workbooks/workbook-dialogs";
import { DetailRow } from "@/components/shared/field";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { WorkbookCutLabel, WorkbookPositionBadge } from "@/components/shared/workbook-position";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { actorNames } from "@/lib/db/payments";
import { scoped } from "@/lib/db/scoped";
import { attachedSessionCount, deleteBlocker, workbookFiguresFor } from "@/lib/db/workbooks";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fullName, localName } from "@/lib/identity";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * **One workbook (Y13, D-Y13 item 3; docs/04 §11.44).** Its details; the
 * stock movements (Receive copies, Return to teacher, Adjust); the sales
 * (Sell — quantity, buyer, method — then a receipt; Void with a reason); the
 * teacher payments (Pay teacher: Advance or Payout, the amount defaulting to
 * what is owed); and the totals.
 *
 * `workbook.view` opens it. Each control shows on its own action
 * (`workbook.manage`: edit, stock, pay; `workbook.sell`: sell, void), and
 * every action re-checks on the server. The totals are the whole history's
 * (a balance, D-Y13 item 13); the movement and sale lists obey the data
 * window (rule 9), and the page says so when it hides older rows. Teacher
 * payments are payout records and are always listed (the settlement
 * carve-out).
 *
 * Z6 (D-Z06): a workbook that ran out reads **Out of stock** (inactive at 0);
 * Receive copies is always offered (it makes the workbook active again) and
 * takes a new price and cut; the details show who can buy; Teacher payments
 * is **Settlement** — the position and "Pay the teacher what's owed"; and a
 * workbook with nothing on hand and a settled teacher can be **deleted** (a
 * soft delete — a deleted workbook's page is not found).
 */
export default async function WorkbookPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "workbook.view");
  const { id } = await params;

  const db = scoped(ctx);
  const book = await db.workbooks.findById(id);
  if (!book) notFound();

  const canManage = ctxCan(ctx, "workbook.manage");
  const canSell = ctxCan(ctx, "workbook.sell");
  const showProfit = ctxCan(ctx, "center.profit.view");
  const [t, locale, figures, movements, sales, payments, methods, attachedSessions] = await Promise.all([
    getTranslations("Workbooks"),
    getLocale(),
    workbookFiguresFor(prisma, ctx.center.id, book.id),
    db.workbookStockMovements.listForWorkbook(book.id),
    db.workbookSales.listForWorkbook(book.id),
    db.workbookTeacherPayments.listForWorkbook(book.id),
    canSell ? db.paymentMethods.listActive() : Promise.resolve([]),
    canManage ? attachedSessionCount(prisma, ctx.center.id, book.id) : Promise.resolve(0),
  ]);
  const actorIds = new Set<string>([
    book.teacherId,
    ...movements.map((row) => row.recordedBy),
    ...sales.flatMap((row) => [row.recordedBy, ...(row.voidedBy ? [row.voidedBy] : [])]),
    ...payments.map((row) => row.paidBy),
  ]);
  const [names, classRows] = await Promise.all([
    actorNames(prisma, ctx.center.id, [...actorIds]),
    canManage ? db.classGroups.list({ active: true, teacherId: book.teacherId }) : Promise.resolve([]),
  ]);
  const nameOf = (userId: string) => {
    const name = names.get(userId);
    return name ? fullName(name) : t("unknownActor");
  };
  const timeZone = centreTimeZone(ctx.settings);
  const teacherName = nameOf(book.teacherId);
  const klass = book.classGroup ? sessionDisplayName(locale, { classGroup: book.classGroup }) : null;
  // Rule 9: the lists stop at the data window; the totals count every sale.
  // Say so only when the list is actually missing older (or more) sales.
  const listedCopies = sales.filter((sale) => !sale.voided).reduce((sum, sale) => sum + sale.quantity, 0);
  const olderHidden = listedCopies < figures.sold;
  // Z6: out of stock first — a workbook that ran out is inactive too.
  const outOfStock = !book.active && figures.onHand < 1;
  const sellBlocked = figures.onHand < 1 ? t("sell.noStock") : !book.active ? t("sell.inactive") : null;
  const statusLabel = book.active ? t("active") : outOfStock ? t("outOfStock") : t("inactive");
  const canDelete = canManage && deleteBlocker(figures) === null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={book.title}
        description={[teacherName, klass ?? t("noClass")].join(" · ")}
        back={{ href: ROUTES.centerWorkbooks, label: t("back") }}
        meta={!book.active ? <Badge variant={outOfStock ? "danger" : "neutral"}>{statusLabel}</Badge> : undefined}
        action={
          canManage || canSell ? (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-start">
              {canManage ? (
                <WorkbookFormButton
                  teachers={[]}
                  classes={classRows.map((row) => ({
                    value: row.id,
                    label: sessionDisplayName(locale, { classGroup: row }),
                    teacherId: row.teacherId,
                  }))}
                  initial={{
                    id: book.id,
                    title: book.title,
                    teacherId: book.teacherId,
                    teacherName,
                    classGroupId: book.classGroupId,
                    price: book.price,
                    centerShareType: book.centerShareType,
                    centerShareValue: book.centerShareValue,
                    active: book.active,
                    buyerRule: book.buyerRule,
                    attachedSessions,
                  }}
                />
              ) : null}
              {canSell ? (
                <SellButton
                  workbookId={book.id}
                  title={book.title}
                  unitPrice={book.price}
                  onHand={figures.onHand}
                  buyerRule={book.buyerRule}
                  className={klass}
                  methods={methods.map((method) => ({ value: method.id, label: method.name }))}
                  disabledReason={sellBlocked}
                />
              ) : null}
            </div>
          ) : undefined
        }
      />

      <StatGrid count={showProfit ? 4 : 3}>
        <StatCard
          label={t("stats.onHand")}
          value={formatNumber(figures.onHand, locale)}
          icon={<NotebookText className="size-4" />}
          hint={t("stats.received", {
            received: formatNumber(figures.received, locale),
            out: formatNumber(figures.returned + figures.adjusted, locale),
          })}
        />
        <StatCard
          label={t("stats.sales")}
          value={formatMoney(figures.salesTotal, locale)}
          hint={t("stats.copiesSold", { count: figures.sold, countLabel: formatNumber(figures.sold, locale) })}
        />
        {showProfit ? <StatCard label={t("stats.branchShare")} value={formatMoney(figures.branchShare, locale)} /> : null}
        <StatCard
          label={t("stats.teacherShare")}
          value={formatMoney(figures.teacherShare, locale)}
          hint={t("stats.paid", { amount: formatMoney(figures.paid, locale) })}
        />
      </StatGrid>

      {/* Y23 (D-Y23): the five fact rows are a narrow card beside the stock
          movements from xl, instead of a full-width card of short rows. */}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <PageSection title={t("details.title")}>
          <Card>
            <CardContent>
              <DetailRow label={t("details.teacher")} value={teacherName} />
              <DetailRow label={t("details.class")} value={klass ?? t("noClass")} />
              <DetailRow label={t("details.price")} value={formatMoney(book.price, locale)} />
              {showProfit ? (
                <div className="flex flex-col gap-1 border-b border-border-subtle py-2 last:border-0 sm:flex-row sm:justify-between sm:gap-4">
                  <span className="text-sm text-text-secondary">{t("details.cut")}</span>
                  <span className="text-sm font-medium text-text-primary">
                    <WorkbookCutLabel type={book.centerShareType} value={book.centerShareValue} />
                  </span>
                </div>
              ) : null}
              <DetailRow label={t("details.buyerRule")} value={t(`buyerRule.${book.buyerRule}`, { class: klass ?? t("noClass") })} />
              <DetailRow label={t("details.status")} value={statusLabel} />
              <DetailRow label={t("details.created")} value={formatDate(book.createdAt, locale)} />
            </CardContent>
          </Card>
        </PageSection>

        <PageSection
          title={t("stock.title")}
          description={t("stock.description")}
          action={
            canManage ? (
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <StockButton
                  workbookId={book.id}
                  kind="RECEIVED"
                  onHand={figures.onHand}
                  restock={{
                    price: book.price,
                    centerShareType: book.centerShareType,
                    centerShareValue: book.centerShareValue,
                    inactive: !book.active,
                  }}
                />
                <StockButton workbookId={book.id} kind="RETURNED" onHand={figures.onHand} disabled={figures.onHand < 1} />
                <StockButton workbookId={book.id} kind="ADJUSTMENT" onHand={figures.onHand} disabled={figures.onHand < 1} />
              </div>
            ) : undefined
          }
        >
          <Card>
            <CardContent>
              {movements.length === 0 ? (
                <EmptyState icon={<NotebookText />} title={t("stock.empty")} description={t("stock.emptyHint")} />
              ) : (
                <ul className="flex flex-col divide-y divide-border-subtle">
                  {movements.map((row) => (
                    <li key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
                      <span className="text-xs tabular-nums text-text-secondary sm:w-40 sm:shrink-0">
                        {formatDateTime(row.recordedAt, locale, timeZone)}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <Badge variant={row.kind === "RECEIVED" ? "success" : row.kind === "RETURNED" ? "info" : "danger"}>
                          {t(`stock.kind.${row.kind}`)}
                        </Badge>
                        <span className="text-sm font-medium tabular-nums text-text-primary">
                          {row.kind === "RECEIVED" ? "+" : "−"}
                          {formatNumber(row.quantity, locale)}
                        </span>
                        {row.unitPrice !== null ? (
                          <span className="text-xs tabular-nums text-text-secondary">
                            {t("stock.atPrice", { price: formatMoney(row.unitPrice, locale) })}
                          </span>
                        ) : null}
                        {row.note ? <span className="min-w-0 break-words text-sm text-text-secondary">{row.note}</span> : null}
                      </span>
                      <span className="text-xs text-text-secondary">{t("by", { name: nameOf(row.recordedBy) })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </PageSection>
      </div>

      <PageSection title={t("sales.title")} description={t("sales.description")}>
        <Card>
          <CardContent className="flex flex-col gap-3">
            {olderHidden ? (
              <FormMessage tone="info">
                {db.visibilityFloor
                  ? t("windowNote", { date: formatDate(db.visibilityFloor, locale) })
                  : t("listCapped")}
              </FormMessage>
            ) : null}
            {sales.length === 0 ? (
              <EmptyState icon={<NotebookText />} title={t("sales.empty")} description={t("sales.emptyHint")} />
            ) : (
              <ul className="flex flex-col gap-3 md:gap-0">
                {sales.map((sale) => {
                  const buyer = sale.studentProfile
                    ? fullName(localName(sale.studentProfile, sale.studentProfile.user))
                    : sale.buyerName ?? t("sales.walkIn");
                  const struck = sale.voided ? "line-through text-text-secondary" : "";
                  return (
                    <li
                      key={sale.id}
                      className="flex flex-col gap-2 rounded-xl border border-border p-3 md:flex-row md:flex-wrap md:items-center md:gap-4 md:rounded-none md:border-0 md:border-b md:px-2 md:py-3"
                    >
                      <div className="flex min-w-0 flex-col md:flex-1">
                        <span className={`break-words text-sm font-medium text-text-primary ${struck}`}>{buyer}</span>
                        <span className="text-xs tabular-nums text-text-secondary">
                          {formatDateTime(sale.soldAt, locale, timeZone)} · {t("by", { name: nameOf(sale.recordedBy) })}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 md:justify-end">
                        <span className={`text-sm tabular-nums text-text-secondary ${struck}`}>
                          {t("sales.line", {
                            count: sale.quantity,
                            countLabel: formatNumber(sale.quantity, locale),
                            price: formatMoney(sale.unitPriceSnapshot, locale),
                          })}
                        </span>
                        <span className={`text-sm font-semibold tabular-nums text-text-primary ${struck}`}>
                          {formatMoney(sale.amount, locale)}
                        </span>
                        <Badge variant="neutral">{sale.methodLabelSnapshot}</Badge>
                        {sale.voided ? <Badge variant="danger">{t("sales.voided")}</Badge> : null}
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row md:w-auto">
                        <LinkButton
                          href={ROUTES.centerWorkbookReceipt(book.id, sale.id)}
                          variant="ghost"
                          className="w-full md:h-10 md:w-auto"
                        >
                          <Printer className="size-4" aria-hidden />
                          {t("sales.receipt")}
                        </LinkButton>
                        {canSell && !sale.voided ? <VoidSaleButton saleId={sale.id} /> : null}
                      </div>
                      {sale.voided ? (
                        <p className="text-xs text-text-secondary md:basis-full">
                          {t("sales.voidedMeta", {
                            name: sale.voidedBy ? nameOf(sale.voidedBy) : t("unknownActor"),
                            time: sale.voidedAt ? formatDateTime(sale.voidedAt, locale, timeZone) : "—",
                          })}
                          {sale.voidReason ? ` · ${t("sales.voidReason", { reason: sale.voidReason })}` : null}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </PageSection>

      <PageSection
        title={t("settlement.title")}
        description={t("settlement.description")}
        action={canManage ? <PayTeacherButton workbookId={book.id} teacherName={teacherName} owed={figures.position} /> : undefined}
      >
        <Card>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-col gap-2 rounded-lg bg-surface-subtle p-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm text-text-secondary">
                {t("payments.summary", {
                  earned: formatMoney(figures.teacherShare, locale),
                  advances: formatMoney(figures.advances, locale),
                  payouts: formatMoney(figures.payouts, locale),
                })}
              </span>
              <WorkbookPositionBadge position={figures.position} />
            </div>
            {payments.length === 0 ? (
              <p className="text-sm text-text-secondary">{t("payments.empty")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border-subtle">
                {payments.map((row) => (
                  <li key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <span className="text-xs tabular-nums text-text-secondary sm:w-40 sm:shrink-0">
                      {formatDateTime(row.paidAt, locale, timeZone)}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <Badge variant={row.kind === "ADVANCE" ? "info" : "success"}>{t(`payments.kind.${row.kind}`)}</Badge>
                      <span className="text-sm font-semibold tabular-nums text-text-primary">{formatMoney(row.amount, locale)}</span>
                      {row.note ? <span className="min-w-0 break-words text-sm text-text-secondary">{row.note}</span> : null}
                    </span>
                    <span className="text-xs text-text-secondary">{t("paidBy", { name: nameOf(row.paidBy) })}</span>
                  </li>
                ))}
              </ul>
            )}
            {canDelete ? (
              // Z6 (D-Z06 item 6) — nothing on hand and the teacher settled.
              <div className="flex flex-col gap-2 border-t border-border-subtle pt-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-text-secondary">{t("delete.offer")}</p>
                <DeleteWorkbookButton workbookId={book.id} title={book.title} />
              </div>
            ) : null}
          </CardContent>
        </Card>
      </PageSection>
    </div>
  );
}
