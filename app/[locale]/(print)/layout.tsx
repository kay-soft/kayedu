import type { ReactNode } from "react";
import { getLocale } from "next-intl/server";

import { AreaMessages } from "@/components/shell/area-messages";
import { isCenterStaffRole } from "@/lib/auth/permissions";
import { getCurrentUser } from "@/lib/auth/session";
import { getParentChildren, getUserCenterRelations } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { ownsAnyWorkspace } from "@/lib/db/workspaces";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/**
 * The print experience — the same role gate as `(center)`/`(teacher)`, but
 * without the app shell, because a sidebar has no business on a printed page.
 *
 * Route groups add no URL segment, so these pages still live under the
 * record they belong to (`/students/[id]/card`, `/teacher/sessions/[id]/print`);
 * they simply render outside the ERP/portal chrome. This layout only checks
 * that the user has *some* print-worthy experience — a staff or TEACHER role
 * at some branch; each page still resolves its own context (a centre page's
 * `getTenantContext("center")`, the teacher sheet's `getTeacherScope()`, U7)
 * and permission check (docs/02 §7), exactly like the M3 card/paper pages
 * already do. U7: no active branch is resolved here — a teacher at several
 * branches has none, and must still reach their own session's sheet.
 * Z8 (D-Z08 item 2): the owner of a PERSONAL workspace may print too (a
 * workspace sale's receipt) — a workspace is never a centre relation, so a
 * workspace-only teacher has none; the receipt resolves the workspace itself.
 * D-SUB-7: a platform admin prints KayEdu's own receipts, and may have no
 * branch at all; that page asks for the platform admin itself.
 * ADD4 (D-ADD4-8): a parent with a child to read prints that child's report,
 * and nothing else: every other page here asks for its own role.
 */
export default async function PrintLayout({
  children,
}: {
  children: ReactNode;
}) {
  const locale = await getLocale();
  const user = await getCurrentUser();
  if (!user) redirect({ href: ROUTES.login, locale });
  const relations = await getUserCenterRelations(user!.id);
  const printable = relations.some((relation) =>
    relation.roles.some((role) => role === "TEACHER" || isCenterStaffRole(role)),
  );
  if (!printable && !user!.isPlatformAdmin && !(await ownsAnyWorkspace(prisma, user!.id)) && (await getParentChildren(user!.id)).options.length === 0) {
    redirect({ href: "/", locale });
  }

  return (
    // AA3: what is on this page is what comes out on paper, so it stays light in dark mode.
    <AreaMessages area="print">
      <div className="theme-light min-h-dvh bg-canvas text-text-primary print:min-h-0 print:bg-surface">
        {children}
      </div>
    </AreaMessages>
  );
}
