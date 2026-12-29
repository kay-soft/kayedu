import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChevronRight, Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { LinkedBadge } from "@/components/teacher/workspaces/linked-badge";
import { AddWorkspaceStudentButton, CopyWorkspaceStudentButton } from "@/components/teacher/workspaces/workspace-student-controls";
import { RowActions } from "@/components/shared/action-bar";
import { EmptyState } from "@/components/shared/empty-state";
import { Ltr } from "@/components/shared/ltr";
import { PageSection } from "@/components/shared/page-section";
import { signupPhoneAutoLinkEnabled } from "@/lib/auth/auth-config";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { catalogLabel } from "@/lib/catalog";
import { listCatalogEducationSystems, listCatalogGrades } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { copyableWorkspaceStudents, listWorkspaceStudents } from "@/lib/db/workspace-students";
import { Link } from "@/lib/i18n/navigation";
import { displayName } from "@/lib/person-name";
import { formatPhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("WorkspaceStudents");
  return { title: t("title") };
}

/**
 * A workspace's Students (W8b, D-W39; docs/04 §11.37). The workspace is
 * resolved for its owner only (`getWorkspaceContext`), and every read is
 * scoped by its `centerId`. Each student is the workspace's own record with
 * **Linked** or **Not linked** — never the account behind it, and never a
 * pending invitation.
 *
 * BUG8 (note 37): a row holds no buttons, it opens the student's own page.
 * Add and copy show only while the workspace takes writes. One column of rows
 * at every width, so nothing scrolls sideways.
 */
export default async function WorkspaceStudentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const [t, locale] = await Promise.all([getTranslations("WorkspaceStudents"), getLocale()]);
  const writable = workspaceOffersWrites(ctx);
  const [students, grades, systems, copyable] = await Promise.all([
    listWorkspaceStudents(prisma, ctx.center.id),
    writable ? listCatalogGrades(prisma) : Promise.resolve([]),
    writable ? listCatalogEducationSystems(prisma) : Promise.resolve([]),
    writable ? copyableWorkspaceStudents(prisma, ctx.user.id, ctx.center.id) : Promise.resolve([]),
  ]);
  const gradeOptions = grades.map((grade) => ({ id: grade.id, label: catalogLabel(locale, grade) }));
  const systemOptions = systems.map((system) => ({ id: system.id, label: catalogLabel(locale, system) }));
  const copyGroups = copyable.map((group) => ({
    workspaceId: group.workspaceId,
    workspaceName: group.workspaceName,
    students: group.students.map((student) => ({
      id: student.id,
      label: `${displayName(student, locale)} · ${formatPhone(student.phone)}`,
    })),
  }));

  return (
    <PageSection
      title={t("title")}
      description={t("description")}
      action={
        writable ? (
          <RowActions className="sm:justify-end">
            <AddWorkspaceStudentButton
              workspaceId={ctx.center.id}
              grades={gradeOptions}
              systems={systemOptions}
              asksOwner={signupPhoneAutoLinkEnabled()}
            />
            <CopyWorkspaceStudentButton workspaceId={ctx.center.id} groups={copyGroups} />
          </RowActions>
        ) : undefined
      }
    >
      {students.length === 0 ? (
        <EmptyState icon={<Users />} title={t("empty")} description={writable ? t("emptyHint") : undefined} />
      ) : (
        <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {students.map((student) => {
            const name = displayName(student, locale);
            return (
              <li key={student.id}>
                <Link
                  href={ROUTES.teacherWorkspaceStudent(ctx.center.id, student.id)}
                  aria-label={t("open", { name })}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 transition-ui focus-ring hover:bg-surface-hover active:bg-surface-active"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold break-words text-text-primary">{name}</span>
                    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
                      <span className="tabular-nums">{t("code", { code: student.studentCode })}</span>
                      {student.phone ? <Ltr className="tabular-nums">{formatPhone(student.phone)}</Ltr> : null}
                      {student.grade ? <span>{catalogLabel(locale, student.grade)}</span> : null}
                      {student.educationSystem ? <span>{catalogLabel(locale, student.educationSystem)}</span> : null}
                      <span>{t("classes", { count: student.activeClasses })}</span>
                    </span>
                  </span>
                  <LinkedBadge linked={student.linked} />
                  <ChevronRight className="size-4 shrink-0 text-text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </PageSection>
  );
}
