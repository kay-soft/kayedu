import { Wallet } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import {
  createExpenseCategoryAction,
  deleteExpenseCategoryAction,
  toggleExpenseCategoryAction,
  updateExpenseCategoryAction,
} from "@/app/[locale]/(center)/expenses/actions";
import { ExpenseCategoriesDialog } from "@/app/[locale]/(center)/expenses/categories-dialog";
import { ExpenseForm } from "@/app/[locale]/(center)/expenses/expense-form";
import { ExpenseRow, type ExpenseRowData } from "@/app/[locale]/(center)/expenses/expense-row";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { Pagination } from "@/components/center/pagination";
import { DateFilter } from "@/components/shared/date-filter";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import type { EntityRecord } from "@/components/settings/entity-manager";
import type { EntityField } from "@/components/settings/entity-fields";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { offersMethodChange } from "@/lib/auth/method-correction";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { expenseTotals } from "@/lib/db/analytics";
import { prisma } from "@/lib/db/client";
import { rowMethodsOf } from "@/lib/db/method-corrections";
import { actorNames } from "@/lib/db/payments";
import { scoped, scopedIgnoringVisibilityWindow } from "@/lib/db/scoped";
import { clampRangeToVisibility, visibilityWindowFloor } from "@/lib/db/visibility";
import { expenseCategoryLabel } from "@/lib/expense-category";
import { formatMoney, formatNumber } from "@/lib/format";
import { singleMethod } from "@/lib/method-correction";
import { ROUTES } from "@/lib/routes";
import {
  centreTimeZone,
  dateKey,
  resolveSharedDateFilter,
  todayInTimezone,
} from "@/lib/scheduling";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import { expenseFilterSchema } from "@/lib/validation/analytics";
import { toSharedDateFilterInput } from "@/lib/validation/date-filter";
import { ResultsRegion } from "@/components/shared/results-region";
import { displayName } from "@/lib/person-name";

/**
 * Expenses (M6, spec §4.1 item 6): category CRUD (Y1: in the header's Categories
 * dialog, not the page body), add-expense form, and a
 * filtered, paginated ledger — feeding directly into Analytics' "net" figure
 * (`lib/db/analytics.ts`'s `expenseTotals`, shared rather than recomputed
 * here). `expense.manage` is OWNER/MANAGER only, so a receptionist has no
 * path to this screen at all (spec §3's profit-denial pattern). A voided
 * expense (D-24) stays in the list — struck through, with who voided it, when
 * and why — and is left out of every total.
 */
export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "expense.manage");

  const rawParams = await searchParams;
  const parsedFilters = expenseFilterSchema.safeParse(rawParams);
  const filters = parsedFilters.success
    ? parsedFilters.data
    : { range: "day" as const, date: null, from: null, to: null };

  // R7b: the centre's calendar day anchors the filter, the floor, the
  // picker's today marker and the add-expense form's default date.
  const now = new Date();
  const timeZone = centreTimeZone(ctx.settings);
  const todayIso = dateKey(todayInTimezone(timeZone, now));
  // Clamped to the data-visibility window (M19, docs/01 §7) before it reaches
  // either the aggregate below or the ledger's own `where`.
  const { start: from, end: to } = clampRangeToVisibility(
    resolveSharedDateFilter(toSharedDateFilterInput(filters), timeZone, now),
    visibilityWindowFloor(ctx, now),
  );

  const db = scoped(ctx);
  const t = await getTranslations("Expenses");
  const locale = await getLocale();

  const [categories, methods, totals] = await Promise.all([
    db.expenseCategories.list(),
    db.paymentMethods.listActive(),
    expenseTotals(prisma, ctx.center.id, { from, to }),
  ]);

  const page = parsePageParam(rawParams.page);
  const pageSize = DEFAULT_PAGE_SIZE;
  const where = {
    ...(from || to
      ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
  };
  const [rows, total] = await Promise.all([
    db.expenses.search({ where, take: pageSize, skip: (page - 1) * pageSize }),
    db.expenses.count(where),
  ]);

  const [voiders, rowMethods] = await Promise.all([
    actorNames(
      prisma,
      ctx.center.id,
      [...new Set(rows.map((expense) => expense.voidedBy).filter((id): id is string => Boolean(id)))],
    ),
    rowMethodsOf(
      prisma,
      ctx.center.id,
      "expense",
      rows.map((expense) => ({ id: expense.id, total: expense.amount, parts: singleMethod(expense), voided: expense.voided })),
      offersMethodChange(ctx, "expense"),
    ),
  ]);
  const methodOptions = methods.map(({ id, name }) => ({ id, name }));
  const tableRows: ExpenseRowData[] = rows.map((expense) => {
    const voider = expense.voidedBy ? voiders.get(expense.voidedBy) : undefined;
    return {
      id: expense.id,
      date: dateKey(expense.date),
      categoryName: expense.category ? expenseCategoryLabel(expense.category, locale) : null,
      amount: expense.amount,
      methodLabel: expense.methodLabelSnapshot,
      method: rowMethods.get(expense.id)!,
      note: expense.note,
      voided: expense.voided
        ? {
            reason: expense.voidReason,
            at: expense.voidedAt ? expense.voidedAt.toISOString() : null,
            byName: voider ? displayName(voider, locale) : null,
          }
        : null,
    };
  });

  const categoryOptions = categories
    .filter((category) => category.active)
    .map((category) => ({ value: category.id, label: expenseCategoryLabel(category, locale) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));

  const categoryFields: EntityField[] = [
    // AA1 (D-AA1): English first. Free text in either script, so each field follows what is typed.
    { name: "nameEn", kind: "text", label: t("categories.fields.nameEn"), required: true, dir: "auto" },
    { name: "nameAr", kind: "text", label: t("categories.fields.nameAr"), required: true, dir: "auto" },
  ];
  // Delete is offered only for a category no expense uses - counted however
  // old the expense (the integrity opt-out, SEC-62), the same rule the delete
  // action enforces. A used category can only be deactivated.
  const integrity = scopedIgnoringVisibilityWindow(ctx, "integrity");
  const usage = await Promise.all(
    categories.map((category) => integrity.expenses.count({ categoryId: category.id })),
  );
  const categoryRecords: EntityRecord[] = categories.map((category, index) => ({
    id: category.id,
    active: category.active,
    values: { nameEn: category.nameEn ?? category.name, nameAr: category.nameAr ?? category.name },
    cells: [category.nameEn ?? category.name, category.nameAr ?? category.name],
    deletable: usage[index] === 0,
  }));

  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (filters.range !== "day") params.set("range", filters.range);
    if (filters.date) params.set("date", filters.date);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `${ROUTES.centerExpenses}?${qs}` : ROUTES.centerExpenses;
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        action={
          <ExpenseCategoriesDialog
            fields={categoryFields}
            records={categoryRecords}
            createAction={createExpenseCategoryAction}
            updateAction={updateExpenseCategoryAction}
            toggleAction={toggleExpenseCategoryAction}
            deleteAction={deleteExpenseCategoryAction}
          />
        }
      />

      <StatGrid count={2}>
        <StatCard
          label={t("stats.total")}
          value={formatMoney(totals.total, locale)}
          icon={<Wallet className="size-4" />}
        />
        <StatCard label={t("stats.count")} value={formatNumber(totals.count, locale)} />
      </StatGrid>

      <Card>
        <CardHeader>
          <CardTitle>{t("addTitle")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ExpenseForm
            categories={categoryOptions}
            methods={methodOptions}
            rowCount={total}
            todayIso={todayIso}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("listTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FilterBar>
            <DateFilter
              value={{
                range: filters.range,
                date: filters.date ?? "",
                from: filters.from ?? "",
                to: filters.to ?? "",
              }}
              todayIso={todayIso}
              resetHref={ROUTES.centerExpenses}
            />
          </FilterBar>

          <ResultsRegion className="flex flex-col gap-4">
            {tableRows.length === 0 ? (
              <EmptyState
                icon={<Wallet />}
                title={t("empty")}
                description={t("emptyHint")}
              />
            ) : (
              <ListTable>
                <ListHeader>
                  <span className="w-32 shrink-0">{t("columns.date")}</span>
                  <span className="min-w-0 flex-1">{t("columns.category")}</span>
                  <span className="min-w-0 flex-[2]">{t("columns.note")}</span>
                  <span className="w-32 shrink-0">{t("columns.method")}</span>
                  <span className="w-32 shrink-0 text-end">{t("columns.amount")}</span>
                  <span className="w-40 shrink-0 text-end">{t("columns.actions")}</span>
                </ListHeader>

                {tableRows.map((expense) => (
                  <ExpenseRow key={expense.id} expense={expense} methods={methodOptions} timeZone={timeZone} />
                ))}
              </ListTable>
            )}

            <Pagination page={page} pageSize={pageSize} total={total} buildHref={buildHref} />
          </ResultsRegion>
        </CardContent>
      </Card>
    </div>
  );
}
