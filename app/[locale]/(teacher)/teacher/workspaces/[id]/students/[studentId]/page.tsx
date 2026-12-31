import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookOpen, CalendarDays, FileQuestion, FileText, Wallet } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { StudentMoreMenu } from "@/app/[locale]/(teacher)/teacher/workspaces/[id]/students/[studentId]/student-more-menu";
import { StudentFactsLine } from "@/components/center/student-facts-line";
import { RowActions } from "@/components/shared/action-bar";
import { BackLink } from "@/components/shared/back-link";
import { CappedList } from "@/components/shared/capped-list";
import { ContactButton } from "@/components/student-contact/contact-button";
import { DetailCard, DetailLayout } from "@/components/shared/detail-layout";
import { EmptyState } from "@/components/shared/empty-state";
import { DetailRow } from "@/components/shared/field";
import { LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
import { PersonAvatar } from "@/components/shared/person-avatar";
import { ScoreDisplay } from "@/components/shared/score-display";
import { EditWorkspaceStudentButton } from "@/components/teacher/workspaces/workspace-student-controls";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ATTENDANCE_BADGE, attendanceDisplay } from "@/lib/attendance-rules";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { branchName } from "@/lib/branch-name";
import { catalogLabel } from "@/lib/catalog";
import { STUDENT_STATE_BADGE } from "@/lib/db/assessment-attempts";
import { listCatalogEducationSystems, listCatalogGrades } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { activeShareCodeExpiries } from "@/lib/db/workspace-share-codes";
import { workspaceStudentPage, type WorkspaceStudentAssessment } from "@/lib/db/workspace-student-page";
import { parentCodeSlipTexts } from "@/lib/family-slip";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { displayName, parentNameFields } from "@/lib/person-name";
import { formatPhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { classDisplayName, sessionDisplayName } from "@/lib/session-label";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("WorkspaceStudents.page");
  return { title: t("title") };
}

const ROW = "flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between";
const ROW_LINK = "text-sm font-medium break-words text-brand hover:underline";

/**
 * One student of a workspace (BUG8, note 37; docs/04 §11.37), laid out like a
 * branch's student page: who they are with **Edit**, the classes they take with
 * this teacher, the sessions they came to, what they paid and bought, and their
 * homework and exams. The workspace is resolved for its owner and the record
 * inside it, so any other id is not found. Of the account behind the record it
 * says "Linked" or "Not linked", and nothing more (D-W27).
 */
export default async function WorkspaceStudentPage({ params }: { params: Promise<{ id: string; studentId: string }> }) {
  const { id, studentId } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const zone = centreTimeZone(ctx.settings);
  const page = await workspaceStudentPage(prisma, {
    centerId: ctx.center.id,
    ownerUserId: ctx.user.id,
    studentProfileId: studentId,
    zone,
    floor: teacherPortalHistoryFloor(ctx),
  });
  if (!page) notFound();
  const { student, classes, sessions, payments, purchases, assessments } = page;

  const writable = workspaceOffersWrites(ctx);
  const [t, tReport, tTeacher, tAttendance, tAssessments, tParent, locale, slip, grades, systems, shareCodes] = await Promise.all([
    getTranslations("WorkspaceStudents.page"),
    getTranslations("StudentReport"),
    getTranslations("TeacherStudents"),
    getTranslations("Sessions.attendance"),
    getTranslations("StudentAssessments"),
    getTranslations("ParentPortal"),
    getLocale(),
    parentCodeSlipTexts(),
    writable ? listCatalogGrades(prisma) : Promise.resolve([]),
    writable ? listCatalogEducationSystems(prisma) : Promise.resolve([]),
    activeShareCodeExpiries(prisma, ctx.center.id),
  ]);
  const name = displayName(student, locale);
  const workspaceId = ctx.center.id;
  // An entry the catalogue switched off since is still offered while it is this student's own.
  const options = <T extends { id: string; nameAr: string; nameEn: string }>(rows: T[], ownId: string | null, own: { nameAr: string; nameEn: string } | null) => [
    ...rows.map((row) => ({ id: row.id, label: catalogLabel(locale, row) })),
    ...(ownId && own && !rows.some((row) => row.id === ownId) ? [{ id: ownId, label: catalogLabel(locale, own) }] : []),
  ];
  const { parent } = student;
  const shareCodeUntil = student.linked ? undefined : shareCodes.get(student.id);
  const more = (hidden: number) => t("more", { count: hidden });
  const dates = (row: WorkspaceStudentAssessment) => {
    const shown = row.timeZone ?? zone;
    if (row.type === "HOMEWORK") return row.deadline ? tAssessments("dueOn", { date: formatDateTime(row.deadline, locale, shown) }) : "";
    if (!row.windowStart || !row.windowEnd) return "";
    return tAssessments("windowLine", { start: formatDateTime(row.windowStart, locale, shown), end: formatDateTime(row.windowEnd, locale, shown) });
  };

  return (
    <div className="flex flex-col gap-6">
      <BackLink href={ROUTES.teacherWorkspaceStudents(workspaceId)} label={t("back")} />
      <Card>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <PersonAvatar name={name} size="md" />
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold break-words text-text-primary">{name}</h2>
                <Badge variant="neutral">
                  <Ltr className="tabular-nums">{student.studentCode}</Ltr>
                </Badge>
              </div>
              <StudentFactsLine
                facts={{
                  grade: student.grade ? catalogLabel(locale, student.grade) : null,
                  system: student.educationSystem ? catalogLabel(locale, student.educationSystem) : null,
                  phone: student.phone ? formatPhone(student.phone) : null,
                  linked: student.linked,
                }}
              />
            </div>
          </div>
          <RowActions className="sm:justify-end">
            <ContactButton studentProfileId={student.id} name={name} />
            <LinkButton href={ROUTES.teacherWorkspaceStudentReport(workspaceId, student.id)} prefetch={false}>
              <FileText className="size-4" aria-hidden />
              {tReport("open")}
            </LinkButton>
            {writable ? (
              <EditWorkspaceStudentButton
                workspaceId={workspaceId}
                studentProfileId={student.id}
                values={{
                  firstName: student.firstName,
                  lastName: student.lastName,
                  firstNameAr: student.firstNameAr,
                  lastNameAr: student.lastNameAr,
                  phone: student.phone,
                  gradeId: student.gradeId ?? "",
                  educationSystemId: student.educationSystemId ?? "",
                  parentFirstName: parent.parentFirstName ?? "",
                  parentLastName: parent.parentLastName ?? "",
                  parentFirstNameAr: parent.parentFirstNameAr ?? "",
                  parentLastNameAr: parent.parentLastNameAr ?? "",
                  parentPhone: parent.parentPhone ?? "",
                  parentAltPhone: parent.parentAltPhone ?? "",
                }}
                grades={options(grades, student.gradeId, student.grade)}
                systems={options(systems, student.educationSystemId, student.educationSystem)}
              />
            ) : null}
            <StudentMoreMenu
              workspaceId={workspaceId}
              studentProfileId={student.id}
              slip={writable ? { branchName: branchName(ctx.center, locale), studentName: name, ...slip } : null}
              shareCodeUntil={shareCodeUntil ? formatDateTime(shareCodeUntil, locale, zone) : null}
            />
          </RowActions>
        </CardContent>
      </Card>

      <DetailLayout
        main={
          <>
            <DetailCard title={tTeacher("sessionsTitle")} contentClassName="gap-3">
              {sessions.length === 0 ? <EmptyState compact icon={<CalendarDays />} title={tTeacher("sessionsEmpty")} /> : null}
              <CappedList
                items={sessions}
                moreLabel={more}
                render={(attendee) => {
                  const shown = attendanceDisplay(attendee, attendee.session.closedAt !== null);
                  return (
                    <div key={attendee.id} className={ROW}>
                      <div className="min-w-0">
                        <Link href={ROUTES.teacherWorkspaceSession(workspaceId, attendee.session.id)} className={ROW_LINK}>
                          {sessionDisplayName(locale, attendee.session)}
                        </Link>
                        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
                          <span>{formatDate(attendee.session.date, locale)}</span>
                          <span>{tTeacher(attendee.isDropIn ? "cameAs.oneSession" : "cameAs.enrolled")}</span>
                        </p>
                        {attendee.notLetIn ? <NotLetInNote type={attendee.notLetIn} className="mt-1" /> : null}
                      </div>
                      <Badge variant={ATTENDANCE_BADGE[shown]} className="w-fit">
                        {tAttendance(shown)}
                      </Badge>
                    </div>
                  );
                }}
              />
            </DetailCard>

            <DetailCard title={t("assessments")} contentClassName="gap-3">
              {assessments.length === 0 ? <EmptyState compact icon={<FileQuestion />} title={t("assessmentsEmpty")} /> : null}
              <CappedList
                items={assessments}
                moreLabel={more}
                render={(row) => (
                  <div key={row.id} className={ROW}>
                    <div className="min-w-0">
                      <Link
                        href={row.result ? ROUTES.teacherAssessmentAttempt(row.id, row.result.attemptId) : ROUTES.teacherAssessment(row.id)}
                        className={ROW_LINK}
                      >
                        <bdi>{row.title}</bdi>
                      </Link>
                      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
                        <span>{tAssessments(`type.${row.type}`)}</span>
                        <span>{sessionDisplayName(locale, row.about)}</span>
                        <span>{dates(row)}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-3">
                      {row.result?.gradingStatus === "PENDING" ? (
                        <Badge variant="warning">{t("toMark")}</Badge>
                      ) : (
                        <Badge variant={STUDENT_STATE_BADGE[row.state]}>{tAssessments(`state.${row.state}`)}</Badge>
                      )}
                      {row.result && row.result.score !== null && row.result.maxScore !== null ? (
                        <ScoreDisplay size="sm" score={row.result.score} maxScore={row.result.maxScore} />
                      ) : null}
                    </div>
                  </div>
                )}
              />
            </DetailCard>
          </>
        }
        side={
          <>
            <DetailCard title={tTeacher("classes.title")} contentClassName="gap-2">
              {classes.length === 0 ? <EmptyState compact icon={<BookOpen />} title={tTeacher("classes.empty")} /> : null}
              {classes.map((enrollment) => (
                <div key={enrollment.id} className="rounded-xl border border-border p-3">
                  <Link href={ROUTES.teacherWorkspaceClass(workspaceId, enrollment.classGroup.id)} className={ROW_LINK}>
                    {classDisplayName(locale, enrollment.classGroup)}
                  </Link>
                  <p className="mt-1 text-xs text-text-secondary">{tTeacher("classes.since", { date: formatDate(enrollment.activeSince, locale) })}</p>
                </div>
              ))}
            </DetailCard>

            <DetailCard title={t("payments")} contentClassName="gap-3">
              {payments.length + purchases.length === 0 ? <EmptyState compact icon={<Wallet />} title={t("paymentsEmpty")} /> : null}
              <CappedList
                items={payments}
                moreLabel={more}
                render={(row) => (
                  <MoneyRow
                    key={row.id}
                    title={sessionDisplayName(locale, row.session)}
                    details={[formatDate(row.session.date, locale)]}
                    amount={formatMoney(row.amount, locale)}
                    badge={row.refunded ? t("refunded") : null}
                  />
                )}
              />
              {purchases.length > 0 ? <h3 className="text-sm font-semibold text-text-primary">{t("purchases")}</h3> : null}
              <CappedList
                items={purchases}
                moreLabel={more}
                render={(row) => (
                  <MoneyRow
                    key={row.id}
                    title={row.title}
                    details={[tParent(row.kind === "CODE" ? "purchases.codes" : "purchases.copies", { count: row.quantity }), formatDateTime(row.soldAt, locale, zone)]}
                    amount={formatMoney(row.amount, locale)}
                    badge={null}
                  />
                )}
              />
            </DetailCard>

            {/* AA9 (T49): the parent on file: the teacher's own record, changed in Edit. */}
            {parent.parentFirstName || parent.parentPhone || parent.parentAltPhone ? (
              <DetailCard title={t("parent")} contentClassName="gap-1 text-sm">
                {parent.parentFirstName ? <DetailRow label={t("parentName")} value={displayName(parentNameFields(parent), locale)} /> : null}
                {parent.parentPhone ? <DetailRow label={t("parentPhone")} value={parent.parentPhone} phone /> : null}
                {parent.parentAltPhone ? <DetailRow label={t("parentAltPhone")} value={parent.parentAltPhone} phone /> : null}
              </DetailCard>
            ) : null}
          </>
        }
      />
    </div>
  );
}

function MoneyRow({ title, details, amount, badge }: { title: string; details: string[]; amount: string; badge: string | null }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-border p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium break-words text-text-primary" dir="auto">
          {title}
        </p>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
          {details.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-sm font-medium tabular-nums text-text-primary">{amount}</span>
        {badge ? <Badge variant="neutral">{badge}</Badge> : null}
      </div>
    </div>
  );
}
