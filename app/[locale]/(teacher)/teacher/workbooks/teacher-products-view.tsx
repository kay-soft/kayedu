import { KeyRound, NotebookText } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { WorkbookPositionBadge } from "@/components/shared/workbook-position";
import { BranchFilter } from "@/components/teacher/branch-filter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { branchName, type BilingualName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { EMPTY_WORKBOOK_FIGURES, sumWorkbookFigures, workbookFigures } from "@/lib/db/workbooks";
import { formatMoney, formatNumber } from "@/lib/format";
import { sessionDisplayName } from "@/lib/session-label";

/** One branch's products for the teacher, with their figures (the page reads them). */
export type TeacherBranchProducts = {
  center: { id: string } & BilingualName;
  books: Awaited<ReturnType<ReturnType<typeof scoped>["workbooks"]["list"]>>;
  figures: Awaited<ReturnType<typeof workbookFigures>>;
};

/** The figures of one branch's products (the pages' shared read after their own scoped list). */
export async function withFigures(center: { id: string } & BilingualName, books: TeacherBranchProducts["books"]): Promise<TeacherBranchProducts> {
  return { center, books, figures: await workbookFigures(prisma, center.id, books.map((book) => book.id)) };
}

/**
 * The teacher's products per branch, as the Workbooks page (both kinds) and
 * the Codes page (CODE only) read them — each page resolves the scope,
 * asserts `workbook.own.view` and lists its own products pinned to
 * `teacherId = me`; this renders. Counts and money only: never a code.
 */
export async function TeacherProductsView({
  perBranch,
  granting,
  branchFilter,
  codesOnly,
}: {
  perBranch: TeacherBranchProducts[];
  /** The branches in view that grant `workbook.own.view` (the branch filter's choices). */
  granting: { id: string; name: string }[];
  branchFilter: string | null;
  codesOnly: boolean;
}) {
  const withBranch = granting.length > 1;
  const [tBase, tCodes, locale] = await Promise.all([
    getTranslations("Workbooks.teacher"),
    getTranslations("Codes.teacher"),
    getLocale(),
  ]);
  // The page's own words: the Codes page's where it has them.
  const t = codesOnly ? (key: string, values?: Record<string, string>) => (tCodes.has(key) ? tCodes(key, values) : tBase(key, values)) : tBase;
  const Icon = codesOnly ? KeyRound : NotebookText;

  const withBooks = perBranch.filter((entry) => entry.books.length > 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      {withBranch ? (
        <BranchFilter
          branches={granting}
          value={branchFilter ?? ""}
        />
      ) : null}

      <ResultsRegion className="flex flex-col gap-6">
        {withBooks.length === 0 ? (
          <Card>
            <CardContent>
              <EmptyState icon={<Icon />} title={t("empty")} description={t("emptyHint")} />
            </CardContent>
          </Card>
        ) : (
          withBooks.map(({ center, books, figures }) => {
            const total = sumWorkbookFigures(books.map((book) => figures.get(book.id) ?? EMPTY_WORKBOOK_FIGURES));
            return (
              <Card key={center.id}>
                <CardHeader>
                  <CardTitle>{branchName(center, locale)}</CardTitle>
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
                      // Z7: a codes product's own words (in stock, a code).
                      const tk = (key: string, values?: Record<string, string>) =>
                        book.kind === "CODE" && tCodes.has(key) ? tCodes(key, values) : tBase(key, values);
                      return (
                        <li key={book.id} className="flex flex-col gap-3 rounded-xl border border-border p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="break-words text-sm font-semibold text-text-primary">{book.title}</p>
                              <p className="text-xs text-text-secondary">
                                {book.classGroup ? sessionDisplayName(locale, { classGroup: book.classGroup }) : t("noClass")}
                                {" · "}
                                {tk("price", { price: formatMoney(book.price, locale) })}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {book.kind === "CODE" && !codesOnly ? <Badge variant="neutral">{tCodes("badge")}</Badge> : null}
                              {!book.active ? <Badge variant="neutral">{t("inactive")}</Badge> : null}
                              <WorkbookPositionBadge position={figure.position} perspective="teacher" />
                            </div>
                          </div>
                          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                            <Figure label={tk("onHand")} value={formatNumber(figure.onHand, locale)} />
                            <Figure label={tk("sold")} value={formatNumber(figure.sold, locale)} />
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
