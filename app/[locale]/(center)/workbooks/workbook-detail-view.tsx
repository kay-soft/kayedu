import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { KeyRound, NotebookText, Printer } from "lucide-react";

import { getProductText } from "@/components/workbooks/product-text-server";
import {
  DeleteWorkbookButton,
  PayTeacherButton,
  SellAtButton,
  SellButton,
  StockButton,
  VoidSaleButton,
  WorkbookFormButton,
} from "@/components/workbooks/workbook-dialogs";
import { MethodRecord, type ChangeMethodScope } from "@/components/center/change-method";
import { RowActions } from "@/components/shared/action-bar";
import { DetailRow } from "@/components/shared/field";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { WorkbookCutLabel, WorkbookPositionBadge } from "@/components/shared/workbook-position";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { workspaceCorrectMethodAction } from "@/app/[locale]/(teacher)/teacher/workspaces/method-correction-actions";
import { offersMethodChange } from "@/lib/auth/method-correction";
import { ctxCan, type TenantContext } from "@/lib/auth/tenant";
import { redirect } from "@/lib/i18n/navigation";
import { prisma } from "@/lib/db/client";
import { rowMethodsOf } from "@/lib/db/method-corrections";
import { actorNames } from "@/lib/db/payments";
import { scoped } from "@/lib/db/scoped";
import { sellAtSessions, sessionsSellingToday } from "@/lib/db/session-workbooks";
import { deleteBlocker, usedCodeWriteOffs, workbookFiguresFor } from "@/lib/db/workbooks";
import { buyerRuleValue, type WorkbookKindValue } from "@/lib/validation/workbooks";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { singleMethod } from "@/lib/method-correction";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";
import { displayName, localDisplayName } from "@/lib/person-name";

/**
 * **One workbook, or one codes product (Y13, D-Y13 item 3; Z7, D-Z07; docs/04
 * §11.44, §11.46).** One view for both: `/workbooks/[id]` and `/codes/[id]`
 * resolve the context, screen a roll-up and check `workbook.view`, then
 * render this with their `kind`; a product opened under the other kind's
 * route is redirected to its own.
 *
 * Z7 (D-Z07) / AA8 (D-AA8-4, D-AA8-5) — a codes product: the workbook's page
 * in the words of code cards — Receive, Return to teacher and Adjust move a
 * quantity, sales are counts, and no code text is shown anywhere. It has no
 * class and no "Sell at". (An old Z7 used-code write-off keeps its label.)
 *
 * AA8 (D-AA8-3) — a workbook with a class has **Sell at** beside its
 * details: every session of the class, or chosen sessions.
 *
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
 *
 * Z8 (D-Z08 items 1–2): the same page inside a premium teacher's PERSONAL
 * workspace (`workspace`, under the workspace's context and the page's
 * `WorkspaceWorkbookScope`). The owner manages and sells while the workspace
 * takes writes (premium, not archived) and reads only otherwise; there is no
 * cut and no teacher payment, so **Settlement reads Settled** — every sale is
 * the teacher's own — and Delete needs only nothing on hand.
 */
export async function WorkbookDetailView({
  ctx,
  kind,
  id,
  workspace,
}: {
  /** A branch context that holds `workbook.view` (the page checked both). */
  ctx: TenantContext;
  kind: WorkbookKindValue;
  id: string;
  /** Z8 — a PERSONAL workspace's own product (`writable`: premium and not archived). */
  workspace?: { id: string; writable: boolean };
}) {
  const db = scoped(ctx);
  const book = await db.workbooks.findById(id);
  if (!book) notFound();
  if (book.kind !== kind) {
    const locale = await getLocale();
    const href = workspace
      ? book.kind === "CODE"
        ? ROUTES.teacherWorkspaceCode(workspace.id, book.id)
        : ROUTES.teacherWorkspaceWorkbook(workspace.id, book.id)
      : book.kind === "CODE"
        ? ROUTES.centerCode(book.id)
        : ROUTES.centerWorkbook(book.id);
    redirect({ href, locale });
  }
  const isCodes = book.kind === "CODE";
  const Icon = isCodes ? KeyRound : NotebookText;

  // Z8: in a workspace the owner decides (workspaceCan — the page checked it), never the matrix.
  const canManage = workspace ? workspace.writable : ctxCan(ctx, "workbook.manage");
  const canSell = workspace ? workspace.writable : ctxCan(ctx, "workbook.sell");
  const showProfit = workspace ? false : ctxCan(ctx, "center.profit.view");
  const listHref = workspace
    ? isCodes
      ? ROUTES.teacherWorkspaceCodes(workspace.id)
      : ROUTES.teacherWorkspaceWorkbooks(workspace.id)
    : isCodes
      ? ROUTES.centerCodes
      : ROUTES.centerWorkbooks;
  const receiptHref = (saleId: string) =>
    workspace ? ROUTES.teacherWorkspaceWorkbookReceipt(workspace.id, book.id, saleId) : ROUTES.centerWorkbookReceipt(book.id, saleId);
  // AA8 (D-AA8-3): "Sell at" — a workbook with a class only.
  const hasSellAt = !isCodes && book.classGroupId !== null;
  const [t, tPaidWith, tCodes, tSellAt, locale, figures, movements, sales, payments, activeMethods, sellAtRows, sellingToday] = await Promise.all([
    getProductText(book.kind),
    getTranslations("PaidWith"),
    getTranslations("Codes"),
    getTranslations("Workbooks.sellAt"),
    getLocale(),
    workbookFiguresFor(prisma, ctx.center.id, book.id),
    db.workbookStockMovements.listForWorkbook(book.id),
    db.workbookSales.listForWorkbook(book.id),
    db.workbookTeacherPayments.listForWorkbook(book.id),
    canSell || canManage ? db.paymentMethods.listActive() : Promise.resolve([]),
    hasSellAt ? sellAtSessions(prisma, ctx.center.id, book.id) : Promise.resolve([]),
    // BUG3: today's open sessions that offer it — the sale may be made at one.
    canSell ? sessionsSellingToday(prisma, ctx.center.id, book, centreTimeZone(ctx.settings)) : Promise.resolve([]),
  ]);
  // The ADJUSTMENT rows a Z7 used-code void wrote (old history; no code is read).
  const usedWriteOffs = isCodes
    ? await usedCodeWriteOffs(prisma, ctx.center.id, book.id, movements.map((row) => row.id))
    : new Set<string>();
  const actorIds = new Set<string>([
    book.teacherId,
    ...movements.map((row) => row.recordedBy),
    ...sales.flatMap((row) => [row.recordedBy, ...(row.voidedBy ? [row.voidedBy] : [])]),
    ...payments.map((row) => row.paidBy),
  ]);
  const [names, classRows, saleMethods, payoutMethods] = await Promise.all([
    actorNames(prisma, ctx.center.id, [...actorIds]),
    canManage ? db.classGroups.list({ active: true, teacherId: book.teacherId }) : Promise.resolve([]),
    rowMethodsOf(
      prisma,
      ctx.center.id,
      "workbookSale",
      sales.map((sale) => ({ id: sale.id, total: sale.amount, parts: singleMethod(sale), voided: sale.voided })),
      workspace ? canSell : offersMethodChange(ctx, "workbookSale"),
    ),
    rowMethodsOf(
      prisma,
      ctx.center.id,
      "workbookTeacherPayment",
      payments.map((row) => ({ id: row.id, total: row.amount, parts: singleMethod(row) })),
      !workspace && offersMethodChange(ctx, "workbookTeacherPayment"),
    ),
  ]);
  const changeMethods = activeMethods.map(({ id, name }) => ({ id, name }));
  // A workspace never asks: its one method is hidden (D-W40).
  const methods = workspace ? [] : changeMethods;
  const changeScope: ChangeMethodScope | undefined = workspace
    ? { action: workspaceCorrectMethodAction, fields: { workspaceId: workspace.id } }
    : undefined;
  const nameOf = (userId: string) => {
    const name = names.get(userId);
    return name ? displayName(name, locale) : t("unknownActor");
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
  const canDelete = canManage && deleteBlocker(figures, { inWorkspace: Boolean(workspace) }) === null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        headingLevel={workspace ? 2 : 1}
        title={book.title}
        description={
          // AA8 (D-AA8-4): a codes product has no class to name.
          isCodes
            ? workspace
              ? undefined
              : teacherName
            : workspace
              ? (klass ?? t("noClass"))
              : [teacherName, klass ?? t("noClass")].join(" · ")
        }
        back={{ href: listHref, label: t("back") }}
        meta={!book.active ? <Badge variant={outOfStock ? "danger" : "neutral"}>{statusLabel}</Badge> : undefined}
        action={
          canManage || canSell ? (
            <RowActions>
              {canManage ? (
                <WorkbookFormButton
                  kind={book.kind}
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
                    buyerRule: buyerRuleValue(book.buyerRule),
                  }}
                />
              ) : null}
              {canSell ? (
                <SellButton
                  workbookId={book.id}
                  title={book.title}
                  unitPrice={book.price}
                  onHand={figures.onHand}
                  buyerRule={buyerRuleValue(book.buyerRule)}
                  methods={methods.map((method) => ({ value: method.id, label: method.name }))}
                  disabledReason={sellBlocked}
                  kind={book.kind}
                  sessions={sellingToday.map((row) => ({
                    value: row.id,
                    label: t("sell.sessionOption", {
                      time: formatTimeRange(row.startTime, row.endTime, locale),
                      name: sessionDisplayName(locale, row),
                    }),
                  }))}
                />
              ) : null}
            </RowActions>
          ) : undefined
        }
      />

      <StatGrid count={showProfit ? 4 : 3}>
        <StatCard
          label={t("stats.onHand")}
          value={formatNumber(figures.onHand, locale)}
          icon={<Icon className="size-4" />}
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
          label={workspace ? t("stats.yours") : t("stats.teacherShare")}
          value={formatMoney(figures.teacherShare, locale)}
          hint={workspace ? t("stats.yoursHint") : t("stats.paid", { amount: formatMoney(figures.paid, locale) })}
        />
      </StatGrid>

      {/* Y23 (D-Y23): the facts are a card beside the stock movements from xl;
          UI1: two across, so the card is not twice as tall as the movements. */}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <PageSection
          title={t("details.title")}
          action={
            canManage && hasSellAt ? (
              <SellAtButton
                workbookId={book.id}
                sessionsOnly={book.sessionsOnly}
                options={sellAtRows.map((row) => ({
                  id: row.id,
                  label: `${formatDate(row.date, locale)} · ${formatTimeRange(row.startTime, row.endTime, locale)}`,
                  chosen: row.chosen,
                }))}
              />
            ) : undefined
          }
        >
          <Card>
            <CardContent className="grid grid-cols-2 gap-x-4">
              {workspace ? null : <DetailRow label={t("details.teacher")} value={teacherName} />}
              {isCodes ? null : <DetailRow label={t("details.class")} value={klass ?? t("noClass")} />}
              {hasSellAt ? (
                <DetailRow
                  label={tSellAt("label")}
                  value={
                    book.sessionsOnly
                      ? tSellAt("chosenCount", {
                          count: sellAtRows.filter((row) => row.chosen).length,
                          countLabel: formatNumber(sellAtRows.filter((row) => row.chosen).length, locale),
                        })
                      : tSellAt("everySession")
                  }
                />
              ) : null}
              <DetailRow label={t("details.price")} value={formatMoney(book.price, locale)} />
              {showProfit ? (
                <DetailRow label={t("details.cut")}>
                  <WorkbookCutLabel type={book.centerShareType} value={book.centerShareValue} />
                </DetailRow>
              ) : null}
              <DetailRow label={t("details.buyerRule")} value={t(`buyerRule.${buyerRuleValue(book.buyerRule)}`)} />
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
              // AA8 (D-AA8-5): a codes product's cards move like copies.
              <RowActions>
                <StockButton
                  workbookId={book.id}
                  kind="RECEIVED"
                  product={book.kind}
                  onHand={figures.onHand}
                  restock={{
                    price: book.price,
                    centerShareType: book.centerShareType,
                    centerShareValue: book.centerShareValue,
                    inactive: !book.active,
                  }}
                />
                <StockButton workbookId={book.id} kind="RETURNED" product={book.kind} onHand={figures.onHand} disabled={figures.onHand < 1} />
                <StockButton workbookId={book.id} kind="ADJUSTMENT" product={book.kind} onHand={figures.onHand} disabled={figures.onHand < 1} />
              </RowActions>
            ) : undefined
          }
        >
          <Card>
            <CardContent>
              {movements.length === 0 ? (
                <EmptyState icon={<Icon />} title={t("stock.empty")} description={t("stock.emptyHint")} />
              ) : (
                <ul className="flex flex-col divide-y divide-border-subtle">
                  {movements.map((row) => (
                    <li key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
                      <span className="text-xs tabular-nums text-text-secondary sm:w-40 sm:shrink-0">
                        {formatDateTime(row.recordedAt, locale, timeZone)}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <Badge variant={row.kind === "RECEIVED" ? "success" : row.kind === "RETURNED" ? "info" : "danger"}>
                          {usedWriteOffs.has(row.id) ? tCodes("stock.usedOnVoid") : t(`stock.kind.${row.kind}`)}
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
              <EmptyState icon={<Icon />} title={t("sales.empty")} description={t("sales.emptyHint")} />
            ) : (
              <ul className="flex flex-col gap-3 md:gap-0">
                {sales.map((sale) => {
                  const buyer = sale.studentProfile
                    ? localDisplayName(sale.studentProfile, sale.studentProfile.user, locale)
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
                      <RowActions>
                        <LinkButton
                          href={receiptHref(sale.id)}
                          variant="ghost"
                          className="w-full sm:w-auto md:h-10"
                        >
                          <Printer className="size-4" aria-hidden />
                          {t("sales.receipt")}
                        </LinkButton>
                        {canSell && !sale.voided ? <VoidSaleButton saleId={sale.id} kind={book.kind} /> : null}
                      </RowActions>
                      <MethodRecord
                        method={saleMethods.get(sale.id)!}
                        methods={changeMethods}
                        about={buyer}
                        timeZone={timeZone}
                        scope={changeScope}
                        className="md:basis-full md:flex-row md:flex-wrap md:items-center md:justify-between"
                        buttonClassName="w-full md:-ms-4 md:w-fit"
                      />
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
        description={workspace ? t("settlement.workspaceDescription") : t("settlement.description")}
        action={
          canManage && !workspace ? (
            <PayTeacherButton
              workbookId={book.id}
              teacherName={teacherName}
              owed={figures.position}
              methods={methods}
              kind={book.kind}
            />
          ) : undefined
        }
      >
        <Card>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-col gap-2 rounded-lg bg-surface-subtle p-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm text-text-secondary">
                {workspace
                  ? t("settlement.workspaceSummary", { earned: formatMoney(figures.teacherShare, locale) })
                  : t("payments.summary", {
                      earned: formatMoney(figures.teacherShare, locale),
                      advances: formatMoney(figures.advances, locale),
                      payouts: formatMoney(figures.payouts, locale),
                    })}
              </span>
              {/* Z8 (D-Z08 item 1): a workspace product is always settled — the teacher sold their own. */}
              <WorkbookPositionBadge position={workspace ? 0 : figures.position} />
            </div>
            {workspace ? null : payments.length === 0 ? (
              <p className="text-sm text-text-secondary">{t("payments.empty")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border-subtle">
                {payments.map((row) => (
                  <li key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
                    <span className="text-xs tabular-nums text-text-secondary sm:w-40 sm:shrink-0">
                      {formatDateTime(row.paidAt, locale, timeZone)}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <Badge variant={row.kind === "ADVANCE" ? "info" : "success"}>{t(`payments.kind.${row.kind}`)}</Badge>
                      <span className="text-sm font-semibold tabular-nums text-text-primary">{formatMoney(row.amount, locale)}</span>
                      <span className="text-xs text-text-secondary">
                        {tPaidWith("label")}: <bdi>{row.methodLabelSnapshot ?? tPaidWith("notRecorded")}</bdi>
                      </span>
                      {row.note ? <span className="min-w-0 break-words text-sm text-text-secondary">{row.note}</span> : null}
                    </span>
                    <span className="text-xs text-text-secondary">{t("paidBy", { name: nameOf(row.paidBy) })}</span>
                    <MethodRecord
                      method={payoutMethods.get(row.id)!}
                      methods={changeMethods}
                      about={[teacherName, formatDate(row.paidAt, locale)].join(" · ")}
                      timeZone={timeZone}
                      className="sm:basis-full"
                      buttonClassName="w-full sm:-ms-4 sm:w-fit"
                    />
                  </li>
                ))}
              </ul>
            )}
            {canDelete ? (
              // Z6 (D-Z06 item 6) — nothing on hand and the teacher settled.
              <div className="flex flex-col gap-2 border-t border-border-subtle pt-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-text-secondary">{t("delete.offer")}</p>
                <DeleteWorkbookButton workbookId={book.id} title={book.title} kind={book.kind} />
              </div>
            ) : null}
          </CardContent>
        </Card>
      </PageSection>
    </div>
  );
}
