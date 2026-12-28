import { FileQuestion, Plus } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { AssessmentList } from "@/components/teacher/assessment-list";
import { AssessmentPremiumNotice } from "@/components/teacher/assessments/assessment-premium-notice";
import { EmptyState } from "@/components/shared/empty-state";
import { RowActions } from "@/components/shared/action-bar";
import { LinkButton } from "@/components/shared/link-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isPremium } from "@/lib/auth/premium";
import type { TenantContext } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { assessmentResultProgress } from "@/lib/db/assessment-results";
import { findOwnClassForExam, listTeacherAssessments, resolveAssessmentTeacher } from "@/lib/db/assessments";
import { prisma } from "@/lib/db/client";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";

/**
 * A class page's or a session page's own exams and homework (W2), with its
 * create buttons: "New exam" on a class; "Add homework" and — Z9 (D-Z09 item
 * 2) — "Add exam for this session" on a session. Renders nothing where this
 * branch (or workspace) does not let the teacher manage assessments
 * (`resolveAssessmentTeacher` — `assessment.manage.own` at a branch,
 * `workspace.assessments.manage` in a workspace, an active TEACHER
 * membership). A one-time session says why it takes neither (D-W03: no
 * enrolment). The exam entry shows only when the session's class is the
 * teacher's own active class — the builder's own rule (`findOwnClassForExam`),
 * so a per-session cover sees homework only. Without premium the buttons give
 * way to `AssessmentPremiumNotice` (BUG6, D-BUG6-3).
 */
export async function LinkedAssessments(
  props: { ctx: TenantContext } & (
    | { kind: "class"; classGroupId: string; canCreate: boolean }
    | { kind: "session"; sessionId: string; classGroupId: string | null; canCreate: boolean }
  ),
) {
  const teacher = await resolveAssessmentTeacher(prisma, props.ctx);
  if (!teacher) return null;
  const t = await getTranslations("TeacherAssessments");
  const locale = await getLocale();
  const section = props.kind === "class" ? "classSection" : "sessionSection";

  const branchZone = centreTimeZone(props.ctx.settings);
  const now = new Date();
  const history = { floor: teacherPortalHistoryFloor(props.ctx, now), zone: branchZone };
  const rows =
    props.kind === "class"
      ? await listTeacherAssessments(prisma, teacher, { classGroupId: props.classGroupId, history })
      : await listTeacherAssessments(prisma, teacher, { sessionId: props.sessionId, history });
  const progress = await assessmentResultProgress(prisma, { userId: props.ctx.user.id }, teacher, rows.map((row) => row.id), now);
  const branch = `branch=${encodeURIComponent(props.ctx.center.id)}`;
  const oneOff = props.kind === "session" && props.classGroupId === null;

  const creates: { href: string; label: string }[] = [];
  // BUG6 (D-BUG6-3): making one needs premium; the notice stands where the buttons were.
  const premium = isPremium(props.ctx.user, now);
  if (props.canCreate && !oneOff && premium) {
    if (props.kind === "class") {
      creates.push({
        href: `${ROUTES.teacherAssessmentNew}?type=EXAM&${branch}&class=${encodeURIComponent(props.classGroupId)}`,
        label: t("newExam"),
      });
    } else {
      creates.push({
        href: `${ROUTES.teacherAssessmentNew}?type=HOMEWORK&${branch}&session=${encodeURIComponent(props.sessionId)}`,
        label: t("addHomework"),
      });
      const ownClass = props.classGroupId ? await findOwnClassForExam(prisma, teacher, props.classGroupId) : null;
      if (ownClass) {
        creates.push({
          href: `${ROUTES.teacherAssessmentNew}?type=EXAM&${branch}&class=${encodeURIComponent(ownClass.id)}&session=${encodeURIComponent(props.sessionId)}`,
          label: t("addSessionExam"),
        });
      }
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t(`${section}.title`)}</CardTitle>
        {oneOff ? <CardDescription>{t("sessionSection.oneOff")}</CardDescription> : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {rows.length === 0 ? (
          <EmptyState compact icon={<FileQuestion />} title={t(`${section}.empty`)} />
        ) : (
          <AssessmentList
            entries={rows.map((row) => ({ row, branchName: branchName(props.ctx.center, locale), branchZone, progress: progress.get(row.id) }))}
            showBranch={false}
            showClass={props.kind === "session"}
          />
        )}
        {creates.length > 0 ? (
          <RowActions>
            {creates.map((entry) => (
              <LinkButton key={entry.href} href={entry.href} className="w-full sm:w-fit">
                <Plus className="size-4" aria-hidden />
                {entry.label}
              </LinkButton>
            ))}
          </RowActions>
        ) : null}
        {props.canCreate && !oneOff && !premium ? <AssessmentPremiumNotice /> : null}
      </CardContent>
    </Card>
  );
}
