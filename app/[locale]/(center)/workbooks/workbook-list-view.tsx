import { KeyRound, NotebookText } from "lucide-react";
import { getLocale } from "next-intl/server";

import { getProductText } from "@/components/workbooks/product-text-server";
import { WorkbookFormButton } from "@/components/workbooks/workbook-dialogs";
import { EmptyState } from "@/components/shared/empty-state";
import { ListHeader } from "@/components/shared/list-header";
import { WorkbookFilters } from "@/app/[locale]/(center)/workbooks/workbook-filters";
import { BottomActionBar } from "@/components/shared/bottom-action-bar";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { SoftLink } from "@/components/shared/soft-link";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { WorkbookCutLabel, WorkbookPositionBadge } from "@/components/shared/workbook-position";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ctxCan, type TenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { actorNames } from "@/lib/db/payments";
import { scoped } from "@/lib/db/scoped";
import { EMPTY_WORKBOOK_FIGURES, sumWorkbookFigures, workbookFigures } from "@/lib/db/workbooks";
import { formatMoney, formatNumber } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";
import { buyerRuleValue, workbookFilterSchema, type WorkbookKindValue } from "@/lib/validation/workbooks";
import { displayName, localDisplayName } from "@/lib/person-name";

/**
 * **The Workbooks list and the Codes list (Y13, D-Y13 item 3; Z7, D-Z07
 * item 5; docs/04 §11.44, §11.46).** One view for both: the page
 * (`/workbooks` or `/codes`) resolves the context, screens a roll-up and
 * checks `workbook.view`, then renders this with its `kind` — the list
 * reads only that kind's products, and a codes product's words are
 * "codes" (`getProductText`). Below, the workbook wording.
 *
 * **Workbooks (Y13, D-Y13 item 3; docs/04 §11.44).** The branch's list of
 * workbooks teachers hand over: title, teacher, class, price, the branch's
 * cut, copies on hand, copies sold, the teacher's position and whether it is
 * active — filtered by teacher, class and active. `workbook.view` (OWNER,
 * MANAGER, RECEPTIONIST, ACCOUNTANT in the baseline); New workbook needs
 * `workbook.manage`. The cut column needs `center.profit.view`, like every
 * branch-share figure (D-Y12 item 15).
 *
 * The figures are `lib/db/workbooks.ts`'s balances over each workbook's whole
 * history (a current position, D-Y13 item 13). A branch keeps a handful of
 * workbooks, so the list is read whole and filtered in memory.
 *
 * Z6 (D-Z06): a workbook that ran out reads **Out of stock** (inactive at 0;
 * the Inactive filter lists it); one limited to its teacher's students shows
 * the rule (AA8); a deleted workbook is never listed (`scoped(ctx).workbooks`).
 * AA8 (D-AA8-4): a codes product has no class, so the Codes list has no
 * class filter and no class line.
 *
 * Z8 (D-Z08 item 2): the same list inside a premium teacher’s PERSONAL
 * workspace (`workspace`, under the workspace’s own context and the
 * page’s `WorkspaceWorkbookScope`): no teacher (the owner’s own), no cut
 * and no position — the teacher keeps every sale, so the third figure is
 * what they earned; New only while the workspace takes writes (premium, not
 * archived). Authority there is `workspaceCan`, never the matrix.
 */
export async function WorkbookListView({
  ctx,
  kind,
  rawParams,
  workspace,
}: {
  /** A branch context that holds `workbook.view` (the page checked both). */
  ctx: TenantContext;
  kind: WorkbookKindValue;
  rawParams: Record<string, string | undefined>;
  /** Z8 — a PERSONAL workspace’s own products (`writable`: premium and not archived). */
  workspace?: { id: string; writable: boolean };
}) {
  const parsed = workbookFilterSchema.safeParse(rawParams);
  const filters = parsed.success ? parsed.data : { teacher: null, class: null, status: "active" as const };
  const canManage = workspace ? workspace.writable : ctxCan(ctx, "workbook.manage");
  const showCut = workspace ? false : ctxCan(ctx, "center.profit.view");
  const showTeacher = !workspace;
  const productHref = (id: string) =>
    workspace
      ? kind === "CODE"
        ? ROUTES.teacherWorkspaceCode(workspace.id, id)
        : ROUTES.teacherWorkspaceWorkbook(workspace.id, id)
      : kind === "CODE"
        ? ROUTES.centerCode(id)
        : ROUTES.centerWorkbook(id);

  const db = scoped(ctx);
  const [t, locale, all] = await Promise.all([getProductText(kind), getLocale(), db.workbooks.list({ kind })]);
  const Icon = kind === "CODE" ? KeyRound : NotebookText;
  const [figures, names, teacherRows, classRows] = await Promise.all([
    workbookFigures(prisma, ctx.center.id, all.map((book) => book.id)),
    actorNames(prisma, ctx.center.id, [...new Set(all.map((book) => book.teacherId))]),
    canManage && showTeacher ? db.teachers.list({ active: true }) : Promise.resolve([]),
    canManage ? db.classGroups.list({ active: true }) : Promise.resolve([]),
  ]);

  const teacherName = (id: string) => {
    const name = names.get(id);
    return name ? displayName(name, locale) : t("unknownTeacher");
  };
  const className = (book: (typeof all)[number]) =>
    book.classGroup ? sessionDisplayName(locale, { classGroup: book.classGroup }) : null;

  const rows = all.filter(
    (book) =>
      (!filters.teacher || book.teacherId === filters.teacher) &&
      (!filters.class || book.classGroupId === filters.class) &&
      (filters.status === "all" || book.active === (filters.status === "active")),
  );
  const totals = sumWorkbookFigures(rows.map((book) => figures.get(book.id) ?? EMPTY_WORKBOOK_FIGURES));
  const owedToTeachers = rows.reduce((sum, book) => sum + Math.max(0, figures.get(book.id)?.position ?? 0), 0);

  // The filter lists come from the branch's own workbooks.
  const teacherFilterOptions = [...new Set(all.map((book) => book.teacherId))]
    .map((id) => ({ value: id, label: teacherName(id) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
  const classFilterOptions = [
    ...new Map(
      all.filter((book) => book.classGroup).map((book) => [book.classGroupId!, className(book) ?? "—"]),
    ).entries(),
  ].map(([value, label]) => ({ value, label }));

  // The list without its filters — the phone sheet's Reset.
  const listHref = workspace
    ? kind === "CODE"
      ? ROUTES.teacherWorkspaceCodes(workspace.id)
      : ROUTES.teacherWorkspaceWorkbooks(workspace.id)
    : kind === "CODE"
      ? ROUTES.centerCodes
      : ROUTES.centerWorkbooks;

  const teacherOptions = teacherRows.map((row) => ({ value: row.userId, label: localDisplayName(row, row.user, locale) }));
  const classOptions = classRows.map((row) => ({
    value: row.id,
    label: sessionDisplayName(locale, { classGroup: row }),
    teacherId: row.teacherId,
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        headingLevel={workspace ? 2 : 1}
        title={t("title")}
        description={workspace ? t("subtitleWorkspace") : t("subtitle")}
        // Z17 (D-Z17): the page's one main action — at the thumb on a phone.
        action={
          canManage ? (
            <BottomActionBar>
              <WorkbookFormButton teachers={teacherOptions} classes={classOptions} kind={kind} />
            </BottomActionBar>
          ) : undefined
        }
      />

      <Card>
        <CardContent>
          {/* Z17 (D-Z17): one Filters · n button on a phone (ListFilters). */}
          <WorkbookFilters
            teacher={filters.teacher ?? ""}
            classId={filters.class ?? ""}
            status={filters.status}
            teachers={showTeacher ? teacherFilterOptions : undefined}
            classes={kind === "CODE" ? undefined : classFilterOptions}
            resetHref={listHref}
            labels={{
              teacher: t("filters.teacher"),
              allTeachers: t("filters.allTeachers"),
              class: t("filters.class"),
              allClasses: t("filters.allClasses"),
              status: t("filters.status"),
              active: t("filters.active"),
              inactive: t("filters.inactive"),
              all: t("filters.all"),
            }}
          />
        </CardContent>
      </Card>

      <ResultsRegion className="flex flex-col gap-6">
        <StatGrid count={3}>
          <StatCard label={t("stats.onHand")} value={formatNumber(totals.onHand, locale)} icon={<Icon className="size-4" />} />
          <StatCard
            label={t("stats.sales")}
            value={formatMoney(totals.salesTotal, locale)}
            hint={t("stats.copiesSold", { count: totals.sold, countLabel: formatNumber(totals.sold, locale) })}
          />
          {workspace ? (
            // Z8 (D-Z08 item 1): every sale is the teacher’s own — nothing owed or settled.
            <StatCard label={t("stats.yours")} value={formatMoney(totals.teacherShare, locale)} hint={t("stats.yoursHint")} />
          ) : (
            <StatCard label={t("stats.owed")} value={formatMoney(owedToTeachers, locale)} hint={t("stats.owedHint")} />
          )}
        </StatGrid>

        <Card>
          <CardContent>
            {rows.length === 0 ? (
              <EmptyState
                icon={<Icon />}
                title={all.length === 0 ? t("empty") : t("emptyFiltered")}
                description={all.length === 0 ? (canManage ? t("emptyHintManage") : t("emptyHint")) : t("emptyFilteredHint")}
              />
            ) : (
              <ul className="flex flex-col gap-3 lg:gap-0">
                <ListHeader className="md:hidden lg:flex">
                  <span className="min-w-0 flex-[2]">{t("columns.title")}</span>
                  {showTeacher ? <span className="min-w-0 flex-1">{t("columns.teacher")}</span> : null}
                  <span className="w-28 shrink-0 text-end">{t("columns.price")}</span>
                  {showCut ? <span className="w-28 shrink-0 text-end">{t("columns.cut")}</span> : null}
                  <span className="w-20 shrink-0 text-end">{t("columns.onHand")}</span>
                  <span className="w-20 shrink-0 text-end">{t("columns.sold")}</span>
                  {workspace ? null : <span className="w-44 shrink-0 text-end">{t("columns.position")}</span>}
                </ListHeader>
                {rows.map((book) => {
                  const figure = figures.get(book.id) ?? EMPTY_WORKBOOK_FIGURES;
                  const klass = className(book);
                  return (
                    <li
                      key={book.id}
                      className="flex flex-col gap-3 rounded-xl border border-border p-3 lg:flex-row lg:items-center lg:gap-4 lg:rounded-none lg:border-0 lg:border-b lg:px-2 lg:py-3"
                    >
                      <div className="flex min-w-0 flex-col gap-1 lg:flex-[2]">
                        <SoftLink
                          href={productHref(book.id)}
                          className="min-h-11 break-words text-sm font-semibold text-text-primary hover:text-brand lg:min-h-0"
                        >
                          {book.title}
                        </SoftLink>
                        <span className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                          {/* AA8 (D-AA8-4): a codes product has no class. */}
                          {kind === "CODE" ? null : (klass ?? t("noClass"))}
                          {!book.active ? (
                            figure.onHand < 1 ? (
                              <Badge variant="danger">{t("outOfStock")}</Badge>
                            ) : (
                              <Badge variant="neutral">{t("inactive")}</Badge>
                            )
                          ) : null}
                          {book.buyerRule !== "ANYONE" ? (
                            <Badge variant="neutral">{t(`buyerRuleShort.${buyerRuleValue(book.buyerRule)}`)}</Badge>
                          ) : null}
                        </span>
                      </div>
                      {showTeacher ? (
                        <Cell label={t("columns.teacher")} className="lg:flex-1">
                          <span className="break-words">{teacherName(book.teacherId)}</span>
                        </Cell>
                      ) : null}
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:contents">
                        <Cell label={t("columns.price")} className="lg:w-28 lg:text-end">
                          <span className="tabular-nums">{formatMoney(book.price, locale)}</span>
                        </Cell>
                        {showCut ? (
                          <Cell label={t("columns.cut")} className="lg:w-28 lg:text-end">
                            <WorkbookCutLabel type={book.centerShareType} value={book.centerShareValue} />
                          </Cell>
                        ) : null}
                        <Cell label={t("columns.onHand")} className="lg:w-20 lg:text-end">
                          <span className="tabular-nums">{formatNumber(figure.onHand, locale)}</span>
                        </Cell>
                        <Cell label={t("columns.sold")} className="lg:w-20 lg:text-end">
                          <span className="tabular-nums">{formatNumber(figure.sold, locale)}</span>
                        </Cell>
                      </div>
                      {workspace ? null : (
                        <Cell label={t("columns.position")} className="lg:w-44 lg:items-end">
                          <WorkbookPositionBadge position={figure.position} />
                        </Cell>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </ResultsRegion>
    </div>
  );
}

/** A labelled cell: the label shows on a card (below `lg`) and hides in the ledger row. */
function Cell({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-col text-sm text-text-primary lg:shrink-0 ${className ?? ""}`}>
      <span className="text-xs text-text-secondary lg:sr-only">{label}</span>
      {children}
    </div>
  );
}
