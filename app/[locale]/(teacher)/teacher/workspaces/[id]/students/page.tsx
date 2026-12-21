import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { LinkedBadge } from "@/components/teacher/workspaces/linked-badge";
import {
  AddWorkspaceStudentButton,
  CancelInvitationButton,
  CopyWorkspaceStudentButton,
  InviteAgainButton,
  WorkspaceParentButton,
} from "@/components/teacher/workspaces/workspace-student-controls";
import { GenerateParentCodeButton } from "@/app/[locale]/(center)/students/[id]/parent-access";
import type { SlipTexts } from "@/components/family/parent-code-slip";
import { Ltr } from "@/components/shared/ltr";
import { RevokeShareCodeButton, ShareCodeButton } from "@/components/teacher/workspaces/workspace-share-code-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { PageSection } from "@/components/shared/page-section";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { catalogLabel } from "@/lib/catalog";
import { listCatalogEducationSystems, listCatalogGrades } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { activeShareCodeExpiries } from "@/lib/db/workspace-share-codes";
import { copyableWorkspaceStudents, listWorkspaceStudents } from "@/lib/db/workspace-students";
import { formatDateTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { displayName, parentNameFields } from "@/lib/person-name";
import { branchName } from "@/lib/branch-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("WorkspaceStudents");
  return { title: t("title") };
}

/**
 * A workspace's Students (W8b, D-W39; docs/04 §11.37). The workspace is
 * resolved for its owner only (`getWorkspaceContext`), and every read is
 * scoped by its `centerId`. Each student is the workspace's own record with
 * **Linked** or **Not linked** — never the account behind it, and never a
 * pending invitation. Add, copy and "Invite again" show only while the
 * workspace takes writes; "Cancel invitation" stays, since it only withdraws.
 * W10 (D-W43): "Share code" joins them on an unlinked profile (writes only),
 * and "Revoke code" shows while one of the teacher's own codes is active —
 * the code's expiry is the teacher's own fact; who redeemed it is never read.
 * Stacked cards at every width (no table to scroll).
 *
 * AA9 (T49, D-AA9): each card shows the student's parent, with **Parent**
 * (edit the parent block) and **Parent code** (F3's printed code, issued by
 * the workspace) while the workspace takes writes. A parent phone that
 * belongs to a KayEdu account links that parent (T8); the parent then reads
 * this workspace's sessions, classes and attendance for the child, never money.
 */
export default async function WorkspaceStudentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const [t, locale, slipAr, slipEn] = await Promise.all([
    getTranslations("WorkspaceStudents"),
    getLocale(),
    // F3: the printed parent-code slip is bilingual whatever the page's language.
    getTranslations({ locale: "ar", namespace: "Family.slip" }),
    getTranslations({ locale: "en", namespace: "Family.slip" }),
  ]);
  const slipText = (tSlip: typeof slipAr): SlipTexts => ({
    title: tSlip("title"),
    branch: tSlip("branch"),
    student: tSlip("student"),
    code: tSlip("code"),
    link: tSlip("link"),
    handOver: tSlip("handOver"),
    steps: tSlip("steps"),
  });
  const writable = workspaceOffersWrites(ctx);
  const [students, grades, systems, copyable, activeCodes] = await Promise.all([
    listWorkspaceStudents(prisma, ctx.center.id),
    writable ? listCatalogGrades(prisma) : Promise.resolve([]),
    writable ? listCatalogEducationSystems(prisma) : Promise.resolve([]),
    writable ? copyableWorkspaceStudents(prisma, ctx.user.id, ctx.center.id) : Promise.resolve([]),
    activeShareCodeExpiries(prisma, ctx.center.id),
  ]);
  const dateLocale = locale === "en" ? "en" : "ar";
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
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
            <AddWorkspaceStudentButton workspaceId={ctx.center.id} grades={gradeOptions} systems={systemOptions} />
            <CopyWorkspaceStudentButton workspaceId={ctx.center.id} groups={copyGroups} />
          </div>
        ) : undefined
      }
    >
      {students.length === 0 ? (
        <EmptyState icon={<Users />} title={t("empty")} description={writable ? t("emptyHint") : undefined} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {students.map((student) => (
            <li key={student.id} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold text-text-primary">{displayName(student, locale)}</p>
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
                    <span className="tabular-nums">{t("code", { code: student.studentCode })}</span>
                    {student.phone ? (
                      <span dir="ltr" className="tabular-nums">
                        {formatPhone(student.phone)}
                      </span>
                    ) : null}
                    {student.grade ? <span>{catalogLabel(locale, student.grade)}</span> : null}
                    {student.educationSystem ? <span>{catalogLabel(locale, student.educationSystem)}</span> : null}
                    <span>{t("classes", { count: student.activeClasses })}</span>
                  </p>
                </div>
                <LinkedBadge linked={student.linked} />
              </div>
              {/* AA9 (T49): the parent on file — the teacher's own record. */}
              {student.parent.parentFirstName || student.parent.parentPhone ? (
                <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
                  <span>{t("parent.label")}</span>
                  {student.parent.parentFirstName ? (
                    <span className="break-words text-text-primary">{displayName(parentNameFields(student.parent), locale)}</span>
                  ) : null}
                  {student.parent.parentPhone ? (
                    <Ltr className="tabular-nums">{formatPhone(student.parent.parentPhone)}</Ltr>
                  ) : null}
                </p>
              ) : null}
              {writable ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
                  <WorkspaceParentButton
                    workspaceId={ctx.center.id}
                    studentProfileId={student.id}
                    studentName={displayName(student, locale)}
                    values={{
                      parentFirstName: student.parent.parentFirstName ?? "",
                      parentLastName: student.parent.parentLastName ?? "",
                      parentFirstNameAr: student.parent.parentFirstNameAr ?? "",
                      parentLastNameAr: student.parent.parentLastNameAr ?? "",
                      parentPhone: student.parent.parentPhone ?? "",
                      parentAltPhone: student.parent.parentAltPhone ?? "",
                    }}
                  />
                  <GenerateParentCodeButton
                    workspaceId={ctx.center.id}
                    studentProfileId={student.id}
                    replacing={false}
                    disabled={false}
                    disabledReason=""
                    slip={{
                      branchName: branchName(ctx.center, locale),
                      studentName: displayName(student, locale),
                      ar: slipText(slipAr),
                      en: slipText(slipEn),
                    }}
                  />
                </div>
              ) : null}
              {!student.linked ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  {writable ? (
                    <ShareCodeButton
                      workspaceId={ctx.center.id}
                      studentProfileId={student.id}
                      studentName={displayName(student, locale)}
                      hasActiveCode={activeCodes.has(student.id)}
                    />
                  ) : null}
                  {writable ? <InviteAgainButton workspaceId={ctx.center.id} studentProfileId={student.id} /> : null}
                  <CancelInvitationButton workspaceId={ctx.center.id} studentProfileId={student.id} />
                  {activeCodes.has(student.id) ? (
                    <RevokeShareCodeButton
                      workspaceId={ctx.center.id}
                      studentProfileId={student.id}
                      expiresLabel={formatDateTime(activeCodes.get(student.id)!, dateLocale, DEFAULT_TIMEZONE)}
                    />
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  );
}
