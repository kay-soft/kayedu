import { getLocale } from "next-intl/server";
import { TeacherProductsView, withFigures } from "@/app/[locale]/(teacher)/teacher/workbooks/teacher-products-view";
import { ctxCan, requirePermission } from "@/lib/auth/tenant";
import { branchesInView, firstGranting, getTeacherScope } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { scoped } from "@/lib/db/scoped";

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
 *
 * Z7 (D-Z07 items 6–7): this view also serves the teacher's **Codes** page
 * (`/teacher/codes`, codes products only). Workbooks lists both kinds (its list is not filtered by kind) — a
 * codes product badged **Codes**, its figures in codes. Counts and money
 * only: a code itself never reaches the teacher's portal (nothing here
 * reads `WorkbookCode`).
 */
export default async function TeacherWorkbooksPage({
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
    listed.map(async (branch) => withFigures(branch.center, await scoped(branch).workbooks.list({ teacherId: branch.user.id }))),
  );
  return (
    <TeacherProductsView
      perBranch={perBranch}
      granting={granting.map((branch) => ({ id: branch.center.id, name: branchName(branch.center, locale) }))}
      branchFilter={branchFilter}
      codesOnly={false}
    />
  );
}

