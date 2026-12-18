import { loadTeacherProducts } from "@/app/[locale]/(teacher)/teacher/workbooks/load-products";
import { TeacherProductsView } from "@/app/[locale]/(teacher)/teacher/workbooks/teacher-products-view";
import { ctxCan, requirePermission } from "@/lib/auth/tenant";
import { firstGranting, getTeacherWorkspaceScope } from "@/lib/auth/teacher-scope";
import { prisma } from "@/lib/db/client";
import { ownsAnyWorkspace } from "@/lib/db/workspaces";
import { ROUTES } from "@/lib/routes";

/**
 * **The teacher's Workbooks (Y13, D-Y13 item 6; AA8, T48 — global).** Every
 * workbook and code-card product of theirs at every branch in view that lets
 * them see their own (`workbook.own.view`) **and** in every PERSONAL
 * workspace they own (Z8): on hand, sold, revenue and their share in the
 * period, and at a branch the position — owed to them, paid ahead or
 * settled. Totals by place and overall; a Sales tab. Read-only.
 *
 * Each place is its own scoped read pinned to `teacherId = me`, unioned in
 * memory (docs/01 §4); the teacher's own window applies (rule 9 never binds
 * the portal to a centre's). Workspace money stays out of every settlement
 * (rule 15). The nav item shows when they have a product at either kind of
 * place (the shell's `withoutEmptyWorkbooks`).
 */
export default async function TeacherWorkbooksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  // AA8 (T48, D-AA8-10): the page also lists the teacher's own workspaces, so
  // owning one opens it — a workspace-only account too (an empty branch scope);
  // a branch that doesn't grant workbook.own.view is never read (the loader
  // keeps only the granting ones).
  const scope = await getTeacherWorkspaceScope();
  if (scope.inView.length > 0) {
    const ctx = firstGranting(scope, "workbook.own.view");
    if (!ctxCan(ctx, "workbook.own.view") && !(await ownsAnyWorkspace(prisma, scope.user.id))) {
      await requirePermission(ctx, "workbook.own.view");
    }
  }
  const data = await loadTeacherProducts(await searchParams);
  return <TeacherProductsView {...data} basePath={ROUTES.teacherWorkbooks} codesOnly={false} />;
}
