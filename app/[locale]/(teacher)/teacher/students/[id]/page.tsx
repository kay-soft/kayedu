import { notFound } from "next/navigation";
import { BookOpen, CalendarDays } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { StudentBlockForm } from "@/app/[locale]/(teacher)/teacher/students/[id]/block-form";
import { RemoveFromClass } from "@/app/[locale]/(teacher)/teacher/students/[id]/remove-from-class";
import { EmptyState } from "@/components/shared/empty-state";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
import { PageHeader } from "@/components/shared/page-header";
import { ContactButton } from "@/components/student-contact/contact-button";
import { LinkButton } from "@/components/shared/link-button";
import { OwnContactCard } from "@/components/teacher/own-contact-card";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ctxCan } from "@/lib/auth/tenant";
import { findInBranches, getTeacherScope, showsBranches } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { ownContactOf } from "@/lib/db/private-contacts";
import { scoped } from "@/lib/db/scoped";
import { classDisplayName, sessionDisplayName } from "@/lib/session-label";
import { classesWithTeacher, onceEnrolledWithTeacher, studentSessionsWithTeacher, teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { formatDate, formatMoney } from "@/lib/format";
import { Link, redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { ATTENDANCE_BADGE, attendanceDisplay } from "@/lib/attendance-rules";
import { localDisplayName } from "@/lib/person-name";
import { studentFacts } from "@/lib/student-facts";
import { DetailRow } from "@/components/shared/field";

/**
 * A student's history **with this teacher only** (spec §4.2 item 3) — never
 * the student's full cross-teacher record, which would leak other teachers'
 * sessions. Access itself is scoped the same way: a student profile id this
 * teacher has never had an attendance record with 404s here, exactly like a
 * foreign center's id would — unless the student is enrolled now in one of
 * their active classes (AA2, T39: the Class filter lists them before their
 * first session). Then the page shows the name, code and grade that list
 * already shows and no sessions; blocking still needs a student they taught.
 *
 * BUG5 (note 26): it also lists the classes the student takes **with this
 * teacher**, each with Remove from class (`student.manage.own`), and says for
 * each session whether they came as Enrolled or for One session only. Removing
 * a student who never came closes the page, so it leads back to the list.
 *
 * U7: a student profile belongs to one branch; it is found by the same scoped
 * lookup at each branch in view, and everything below reads at that branch.
 */
export default async function TeacherStudentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const scope = await getTeacherScope();
  const { id } = await params;

  const hit = await findInBranches(scope.inView, (branch) => scoped(branch).students.findDetailById(id));
  if (!hit) notFound();
  const { ctx, found: student } = hit!;
  const db = scoped(ctx);

  // U6: a student taught only before the teacher's history floor reads as not found.
  const [sessions, classes, locale] = await Promise.all([
    studentSessionsWithTeacher(prisma, ctx.center.id, ctx.user.id, id, teacherPortalHistoryFloor(ctx)),
    classesWithTeacher(prisma, ctx.center.id, ctx.user.id, id),
    getLocale(),
  ]);
  if (sessions.length === 0 && classes.length === 0) {
    if (await onceEnrolledWithTeacher(prisma, ctx.center.id, ctx.user.id, id)) redirect({ href: ROUTES.teacherStudents, locale });
    notFound();
  }

  const t = await getTranslations("TeacherStudents");
  const tAttendance = await getTranslations("Sessions.attendance");
  const tCommon = await getTranslations("Settings.common");
  const tFacts = await getTranslations("StudentFacts");
  const tOwn = await getTranslations("OwnContact");
  // AA9 (T1, D-AA9-2): no phone in the teacher's view.
  const facts = studentFacts(locale, student, { withPhone: false });
  // ADD6: what they have themselves for this student, from their own copy.
  const ownContact = await ownContactOf(prisma, { teacherUserId: ctx.user.id }, { centerId: ctx.center.id, studentProfileId: student.id });

  const blocks = await db.studentBlocks.list({
    scope: "TEACHER",
    refId: ctx.user.id,
    blockedUserId: student.userId,
  });
  const activeBlock = blocks[0]
    ? { id: blocks[0].id, reason: blocks[0].reason }
    : null;
  // The block action refuses a student this teacher has not taught yet.
  const mayBlock = sessions.length > 0 || activeBlock !== null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={localDisplayName(student, student.user, locale)}
        description={t("detailSubtitle")}
        back={{ href: ROUTES.teacherStudents, label: t("backToList") }}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {showsBranches(scope) ? <span className="text-sm text-text-secondary">{branchName(ctx.center, locale)}</span> : null}
            <span className="text-sm text-text-muted" dir="ltr">
              {student.studentCode}
            </span>
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
        <Card>
          <CardHeader>
            <CardTitle>{t("sessionsTitle")}</CardTitle>
            <CardDescription>{t("sessionsDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            {sessions.length === 0 ? <EmptyState compact icon={<CalendarDays />} title={t("sessionsEmpty")} /> : null}
            <ul className="flex flex-col gap-2">
              {sessions.map((attendee) => (
                <li
                  key={attendee.id}
                  className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <Link
                      href={ROUTES.teacherSession(attendee.session.id)}
                      className="truncate text-sm font-medium text-brand hover:underline"
                    >
                      {sessionDisplayName(locale, attendee.session)}
                    </Link>
                    <p className="mt-1 text-xs text-text-muted">
                      {formatDate(attendee.session.date, locale)}
                      {attendee.payments[0]
                        ? ` · ${formatMoney(attendee.payments[0].amount, locale)}`
                        : ""}
                      {" · "}
                      {t(attendee.isDropIn ? "cameAs.oneSession" : "cameAs.enrolled")}
                    </p>
                    {attendee.notLetIn ? <NotLetInNote type={attendee.notLetIn} className="mt-1" /> : null}
                  </div>
                  <Badge variant={ATTENDANCE_BADGE[attendanceDisplay(attendee, attendee.session.closedAt !== null)]}>
                    {tAttendance(attendanceDisplay(attendee, attendee.session.closedAt !== null))}
                  </Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <OwnContactCard
            contact={ownContact}
            action={
              <>
                <ContactButton studentProfileId={student.id} name={localDisplayName(student, student.user, locale)} className="w-full sm:w-auto" />
                <LinkButton href={ROUTES.teacherPrivateStudents({ q: student.studentCode })} className="w-full sm:w-auto">
                  {tOwn("edit")}
                </LinkButton>
              </>
            }
          />
          <Card>
            <CardHeader>
              <CardTitle>{t("classes.title")}</CardTitle>
              <CardDescription>{t("classes.description")}</CardDescription>
            </CardHeader>
            <CardContent>
              {classes.length === 0 ? <EmptyState compact icon={<BookOpen />} title={t("classes.empty")} /> : null}
              <ul className="flex flex-col gap-2">
                {classes.map((enrollment) => {
                  const name = classDisplayName(locale, enrollment.classGroup);
                  return (
                    <li
                      key={enrollment.id}
                      className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <Link href={ROUTES.teacherClass(enrollment.classGroup.id)} className="text-sm font-medium break-words text-brand hover:underline">
                          {name}
                        </Link>
                        <p className="mt-1 text-xs text-text-muted">{t("classes.since", { date: formatDate(enrollment.activeSince, locale) })}</p>
                      </div>
                      {ctxCan(ctx, "student.manage.own") ? (
                        <RemoveFromClass centerId={ctx.center.id} classGroupId={enrollment.classGroup.id} studentProfileId={student.id} className={name} />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>

          {/* AA9 (T1): grade, education system and whether a KayEdu account is
              behind the record — never the phone (a teacher never sees a
              student's phone, D-AA9-2). */}
          <Card>
            <CardHeader>
              <CardTitle>{t("detailsTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-sm">
              <DetailRow label={t("fields.grade")} value={facts.grade ?? tCommon("none")} />
              <DetailRow label={tFacts("system")} value={facts.system ?? tCommon("none")} />
              <div className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="text-text-secondary">{tFacts("account")}</span>
                <Badge variant={facts.linked ? "success" : "neutral"}>{facts.linked ? tFacts("linked") : tFacts("notLinked")}</Badge>
              </div>
            </CardContent>
          </Card>

          {/* SEC-15: shown only while the matrix grants TEACHER student.block. */}
          {mayBlock && ctxCan(ctx, "student.block") ? (
            <Card>
              <CardHeader>
                <CardTitle>{t("block.title")}</CardTitle>
                <CardDescription>{t("block.description")}</CardDescription>
              </CardHeader>
              <CardContent>
                <StudentBlockForm centerId={ctx.center.id} studentProfileId={student.id} block={activeBlock} />
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
