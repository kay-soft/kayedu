import { getLocale } from "next-intl/server";
import { TeacherProductsView, withFigures } from "@/app/[locale]/(teacher)/teacher/workbooks/teacher-products-view";
import { ctxCan, requirePermission } from "@/lib/auth/tenant";
import { branchesInView, firstGranting, getTeacherScope } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { scoped } from "@/lib/db/scoped";

/**
 * **The teacher's Codes (Z7, D-Z07; docs/04 §11.54).** Their codes products per
 * branch — codes in stock and sold, earned, paid, and the position — the
 * Workbooks page's own view (`TeacherProductsView`) for the CODE kind only.
 * `workbook.own.view`, checked by the view as Workbooks checks it. Counts and
 * money only: never a code.
 */
export default async function TeacherCodesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const scope = await getTeacherScope();
  const locale = await getLocale();
  const ctx = firstGranting(scope, "workbook.own.view");
  await requirePermission(ctx, "workbook.own.view");
  const granting = scope.inView.filter((branch) => ctxCan(branch, "workbook.own.view"));
  const withBranch = granting.length > 1;
  const { branch: rawBranch } = await searchParams;
  const listed = branchesInView({ ...scope, inView: granting }, rawBranch);
  const branchFilter = withBranch && listed.length === 1 ? listed[0].center.id : null;

  const perBranch = await Promise.all(
    listed.map(async (branch) => withFigures(branch.center, await scoped(branch).workbooks.list({ teacherId: branch.user.id, kind: "CODE" }))),
  );
  return (
    <TeacherProductsView
      perBranch={perBranch}
      granting={granting.map((branch) => ({ id: branch.center.id, name: branchName(branch.center, locale) }))}
      branchFilter={branchFilter}
      codesOnly
    />
  );
}
