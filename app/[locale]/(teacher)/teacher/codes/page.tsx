import { loadTeacherProducts } from "@/app/[locale]/(teacher)/teacher/workbooks/load-products";
import { TeacherProductsView } from "@/app/[locale]/(teacher)/teacher/workbooks/teacher-products-view";
import { ctxCan, requirePermission } from "@/lib/auth/tenant";
import { firstGranting, getTeacherWorkspaceScope } from "@/lib/auth/teacher-scope";
import { prisma } from "@/lib/db/client";
import { ownsAnyWorkspace } from "@/lib/db/workspaces";
import { ROUTES } from "@/lib/routes";

/**
 * **The teacher's Codes (Z7; AA8, T48).** The Workbooks page's own view
 * (`TeacherProductsView`) for code-card products only — at every branch in
 * view that grants `workbook.own.view` and in every workspace they own.
 * Counts and money only: a code card has no text (AA8, D-AA8-5).
 */
export default async function TeacherCodesPage({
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
  const data = await loadTeacherProducts(await searchParams, { kind: "CODE" });
  return <TeacherProductsView {...data} basePath={ROUTES.teacherCodes} codesOnly />;
}
