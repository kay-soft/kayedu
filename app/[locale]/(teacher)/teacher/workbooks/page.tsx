import { NotebookText } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { WorkbookPositionBadge } from "@/components/shared/workbook-position";
import { BranchFilter } from "@/components/teacher/branch-filter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ctxCan, requirePermission } from "@/lib/auth/tenant";
import { branchesInView, firstGranting, getTeacherScope } from "@/lib/auth/teacher-scope";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { EMPTY_WORKBOOK_FIGURES, sumWorkbookFigures, workbookFigures } from "@/lib/db/workbooks";
import { formatMoney, formatNumber } from "@/lib/format";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * **The teacher's Workbooks (Y13, D-Y13 item 6; docs/04 §11.44).** Per
 * branch, their own workbooks: copies on hand, sold, what they earned (the
 * teacher shares of non-voided sales), what the branch paid them, and the
 * position — **Owed to you** or **Paid ahead**. Read-only.
 *
 * `workbook.own.view` (TEACHER baseline, Owner-switchable): a branch that
 * switched it off contributes nothing, as its page gate would refuse. Each
 * branch is its own scoped read pinned to `teacherId = me` — never another
 * teacher's row — unioned in memory (docs/01 §4). A teacher's portal is never
 * windowed by a centre (rule 9). The nav item shows only when they have a
 * workbook (the shell's `withoutEmptyWorkbooks`).
 */
export default async function TeacherWorkbooksPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const scope = await getTeacherScope();
  const ctx = firstGranting(scope, "workbook.own.view");
  await requirePermission(ctx, "workbook.own.view");
  const granting = scope.inView.filter((branch) => ctxCan(branch, "workbook.own.view"));
  const withBranch = granting.length > 1;
  const { branch: rawBranch } = await searchParams;
  const listed = branchesInView({ ...scope, inView: granting }, rawBranch);
  const branchFilter = withBranch && listed.length === 1 ? listed[0].center.id : null;

  const [t, locale] = await Promise.all([getTranslations("Workbooks.teacher"), getLocale()]);

  const perBranch = await Promise.all(
    listed.map(async (branch) => {
      const books = await scoped(branch).workbooks.list({ teacherId: branch.user.id });
      const figures = await workbookFigures(prisma, branch.center.id, books.map((book) => book.id));
      return { center: branch.center, books, figures };
    }),
  );
  const withBooks = perBranch.filter((entry) => entry.books.length > 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      {withBranch ? (
        <BranchFilter
          branches={granting.map((branch) => ({ id: branch.center.id, name: branch.center.name }))}
          value={branchFilter ?? ""}
        />
      ) : null}

      <ResultsRegion className="flex flex-col gap-6">
        {withBooks.length === 0 ? (
          <Card>
            <CardContent>
              <EmptyState icon={<NotebookText />} title={t("empty")} description={t("emptyHint")} />
            </CardContent>
          </Card>
        ) : (
          withBooks.map(({ center, books, figures }) => {
            const total = sumWorkbookFigures(books.map((book) => figures.get(book.id) ?? EMPTY_WORKBOOK_FIGURES));
            return (
              <Card key={center.id}>
                <CardHeader>
                  <CardTitle>{center.name}</CardTitle>
                  <CardDescription>
                    {t("branchTotals", {
                      earned: formatMoney(total.teacherShare, locale),
                      paid: formatMoney(total.paid, locale),
                    })}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex justify-end">
                    <WorkbookPositionBadge position={total.position} perspective="teacher" />
                  </div>
                  <ul className="flex flex-col gap-3">
                    {books.map((book) => {
                      const figure = figures.get(book.id) ?? EMPTY_WORKBOOK_FIGURES;
                      return (
                        <li key={book.id} className="flex flex-col gap-3 rounded-xl border border-border p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="break-words text-sm font-semibold text-text-primary">{book.title}</p>
                              <p className="text-xs text-text-secondary">
                                {book.classGroup ? sessionDisplayName(locale, { classGroup: book.classGroup }) : t("noClass")}
                                {" · "}
                                {t("price", { price: formatMoney(book.price, locale) })}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {!book.active ? <Badge variant="neutral">{t("inactive")}</Badge> : null}
                              <WorkbookPositionBadge position={figure.position} perspective="teacher" />
                            </div>
                          </div>
                          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                            <Figure label={t("onHand")} value={formatNumber(figure.onHand, locale)} />
                            <Figure label={t("sold")} value={formatNumber(figure.sold, locale)} />
                            <Figure label={t("earned")} value={formatMoney(figure.teacherShare, locale)} />
                            <Figure label={t("paid")} value={formatMoney(figure.paid, locale)} />
                          </dl>
                        </li>
                      );
                    })}
                  </ul>
                </CardContent>
              </Card>
            );
          })
        )}
      </ResultsRegion>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className="font-medium tabular-nums text-text-primary">{value}</dd>
    </div>
  );
}
