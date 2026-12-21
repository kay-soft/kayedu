import { getLocale } from "next-intl/server";
import { cookies } from "next/headers";

import { toGradePlaces } from "@/app/[locale]/(teacher)/teacher/assessments/scope";
import {
  PLATFORM_BRAND,
  brandFromContext,
  shellScope,
  shellUser,
  type ShellFrame,
} from "@/components/shell/from-context";
import { shellExperiences } from "@/components/shell/experience-switcher-data";
import {
  TEACHER_WORKSPACE_ONLY_NAV,
  teacherNavAcross,
  withPendingCount,
  withoutEmptyWorkbooks,
} from "@/components/shell/nav";
import { getPendingTeacherApprovalCounts } from "@/lib/auth/approval-counts";
import { ctxCan, requireTeacherUser } from "@/lib/auth/tenant";
import { getTeacherScope } from "@/lib/auth/teacher-scope";
import { teacherToGradeTotal } from "@/lib/db/assessment-results";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { ownsAnyWorkspace, ownsWorkspaceProducts } from "@/lib/db/workspaces";
import { unreadNotificationCount } from "@/lib/notifications/reach";
import { ROUTES } from "@/lib/routes";
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/ui/sidebar-cookie";

/**
 * The teacher portal's shell (F2: shared by `(teacher)/layout.tsx` and
 * Account settings). Role gate: a TEACHER role at some branch — except a
 * teacher with **zero** centres, who gets a minimal shell around the centre
 * directory (`/teacher/centers`, M15) under the platform default brand.
 * `requireTeacherUser()` never redirects a zero-relation user away, unlike
 * `requireExperience("teacher")` — see its doc comment (`lib/auth/tenant.ts`)
 * for why that matters here.
 *
 * W8a (D-W38 item 11): a teacher with no branch but a PERSONAL workspace gets
 * the same minimal shell with Workspaces first (their landing), Earnings
 * (W8d — their workspaces' money), Assistants (W8d: an assistant works in
 * their workspaces too) and the centre directory.
 * W9 (D-W42 item 7): that shell also lists the Calendar and Exams & homework
 * (`TEACHER_WORKSPACE_ONLY_NAV`), and a teacher at a branch who owns a
 * workspace always has Exams & homework.
 * A teacher with neither keeps the directory alone (M15, unchanged); with
 * premium, the directory links to Workspaces to create the first one.
 * Workspaces never join the branch scope.
 *
 * U7: the portal reads **All branches** by default (`getTeacherScope`). The
 * nav shows an item when any branch in view would show it, the Approvals
 * badge sums the branches that let this teacher act, and the header switcher
 * offers All branches above each branch. Under All branches the shell carries
 * the platform brand — no one branch's name stands for all of them.
 *
 * AA11 (D-AA11-10): Exams & homework carries the "To grade" count — final
 * attempts waiting for an essay mark at the branches in view and the teacher's
 * own workspaces (`teacherToGradeTotal`, one scoped read per place).
 */
export async function teacherShell(): Promise<ShellFrame> {
  const session = await requireTeacherUser();
  const [defaultCollapsed, unreadNotifications, experiences] = await Promise.all([
    cookies().then((store) => store.get(SIDEBAR_COLLAPSED_COOKIE)?.value === "1"),
    // W1: the bell's count.
    unreadNotificationCount(session.user.id),
    // W5: the role switcher.
    shellExperiences(session.user.id, "teacher"),
  ]);

  const locale = await getLocale();
  if (!session.hasCenter) {
    const frame: ShellFrame = {
      props: {
        experience: "teacher",
        nav: session.workspaceOnly
          ? TEACHER_WORKSPACE_ONLY_NAV
          : [{ href: ROUTES.teacherCenters, labelKey: "centers", icon: "centers" }],
        brand: PLATFORM_BRAND,
        user: shellUser(session.user, "TEACHER", locale),
        experiences,
        defaultCollapsed,
        unreadNotifications,
      },
    };
    // AA11 (D-AA11-10): a workspace-only teacher marks essays in their workspaces too.
    if (session.workspaceOnly) {
      const toGrade = await teacherToGradeTotal(prisma, session.user.id, await toGradePlaces([], session.user));
      frame.props.nav = withPendingCount(frame.props.nav, ROUTES.teacherAssessments, toGrade);
    }
    return frame;
  }

  const [scope, ownsWorkspace] = await Promise.all([getTeacherScope(), ownsAnyWorkspace(prisma, session.user.id)]);
  // F7 — the teacher's own count: only their classes, only where they may act.
  const approvalCounts = await Promise.all(
    scope.inView
      .filter((ctx) => ctxCan(ctx, "reservation.manage.own"))
      .map((ctx) => getPendingTeacherApprovalCounts(ctx)),
  );
  const pending = approvalCounts.reduce((sum, counts) => sum + counts.total, 0);
  // Y13 (D-Y13 item 6) — Workbooks shows only for a teacher with one, at a
  // branch in view that lets them see their own (`workbook.own.view`); AA8
  // (T48): or in a workspace they own — the page is global.
  const [workbookCounts, workspaceProducts] = await Promise.all([
    Promise.all(
      scope.inView
        .filter((ctx) => ctxCan(ctx, "workbook.own.view"))
        .map((ctx) => scoped(ctx).workbooks.count({ teacherId: ctx.user.id })),
    ),
    ownsWorkspace ? ownsWorkspaceProducts(prisma, session.user.id) : Promise.resolve(false),
  ]);
  const hasWorkbooks = workbookCounts.some((count) => count > 0) || workspaceProducts;
  const toGrade = await teacherToGradeTotal(
    prisma,
    session.user.id,
    await toGradePlaces(scope.inView, scope.user),
  );
  const teacherRelations = session.relations.filter((relation) => relation.roles.includes("TEACHER"));
  return {
    props: {
      experience: "teacher",
      nav: withoutEmptyWorkbooks(
        withPendingCount(
          withPendingCount(
            teacherNavAcross(scope.inView.map((ctx) => ({ role: ctx.role, grants: ctx.grants })), { ownsWorkspace }),
            ROUTES.teacherApprovals,
            pending,
          ),
          ROUTES.teacherAssessments,
          toGrade,
        ),
        hasWorkbooks,
      ),
      brand: scope.selected ? brandFromContext(scope.selected, locale) : PLATFORM_BRAND,
      user: shellUser(scope.user, "TEACHER", await getLocale()),
      scope: { ...shellScope(teacherRelations, [], scope.selected?.center.id ?? null, locale), mode: "teacher" },
      experiences,
      defaultCollapsed,
      unreadNotifications,
    },
  };
}
