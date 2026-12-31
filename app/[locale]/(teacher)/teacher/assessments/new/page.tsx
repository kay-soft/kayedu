import { notFound } from "next/navigation";
import { BookOpen, CalendarDays } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { AssessmentBuilder } from "@/app/[locale]/(teacher)/teacher/assessments/builder";
import { namedEntrySessions } from "@/app/[locale]/(teacher)/teacher/assessments/entry-sessions";
import { examSessionOptions, sessionWhen } from "@/app/[locale]/(teacher)/teacher/assessments/exam-session-options";
import { newPayload } from "@/app/[locale]/(teacher)/teacher/assessments/initial";
import { assessmentBranches, assessmentReadOnlyReason, requireAssessmentSources, type AssessmentBranch } from "@/app/[locale]/(teacher)/teacher/assessments/scope";
import { AssessmentPremiumNotice } from "@/components/teacher/assessments/assessment-premium-notice";
import { ExamSessionPicks } from "@/components/teacher/assessments/exam-session-picks";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { sessionInstant } from "@/lib/assessments";
import { isPremium } from "@/lib/auth/premium";
import { findInBranches, getTeacherWorkspaceScope } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import {
  PICKER_RECENT_DAYS,
  PICKER_UPCOMING_DAYS,
  assessmentSessionChoices,
  findClassSessionForExam,
  findOwnClassForExam,
  findOwnExamSession,
  findOwnSessionForHomework,
  homeworkDeadlineFor,
  sessionZone,
} from "@/lib/db/assessments";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { formatDate, formatTimeRange } from "@/lib/format";
import { Link, redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { addDays, dateKey, todayInTimezone } from "@/lib/scheduling";
import { assessmentPlaceLabel, sessionDisplayName } from "@/lib/session-label";

/**
 * A new exam or homework (W2). Nothing is written until the first "Save
 * draft" (the builder's action creates it and lands on its edit page), so an
 * abandoned "New exam" leaves no empty row.
 *
 * - `?type=HOMEWORK&session=…` — from a session page: the session must be the
 *   teacher's own class session (D-W03); the deadline is pre-filled.
 * - `?type=EXAM&class=…` — from a class page or this step: the teacher's own
 *   active class. Z9 (D-Z09 item 2): `&session=…` from a session page links
 *   the exam to one of that class's live sessions (D-W02: optional).
 * - `?type=EXAM&session=…` with no class (BUG7, D-BUG7-3): the exam is attached
 *   to that exam session — the teacher's own, on a class or one-time — and only
 *   the students checked in to it can open it. Its times start as the session's.
 * - `?type=EXAM` alone — first choose the class (every branch in view that
 *   grants `assessment.manage.own`), or an exam session with no online exam yet.
 *
 * AA12 (T43, D-AA12-13): **New homework** and **New exam** on Exams & homework
 * open the two pickers here — `?type=HOMEWORK` alone lists the teacher's own
 * sessions to set it from (upcoming first, then the last
 * `PICKER_RECENT_DAYS` — homework on a held session is allowed, D-W03), and
 * `?type=EXAM` alone their active classes, each with its next sessions to link
 * (optional, D-W02). Both read **every** branch where the teacher may build
 * (`scope.contexts`, whatever the branch switcher picked) and every writable
 * workspace they own, and name each row's place: "— Branch: …" or
 * "— Workspace: …". The builder pages find the picked row the same way.
 *
 * W9 (D-W42 items 1, 5, 7): the teacher's own PERSONAL workspaces are sources
 * too — their classes are offered (named, tagged Private) only while the
 * workspace takes writes; a direct link to a read-only one shows the reason
 * instead of the builder.
 *
 * BUG6 (D-BUG6-3): without premium every way in shows `AssessmentPremiumNotice`
 * instead of a picker or the builder, at a branch too.
 */
export default async function NewAssessmentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  // W9 (D-W42 item 7): a workspace-only teacher reaches it too; the gate is below.
  const scope = await getTeacherWorkspaceScope();
  const params = await searchParams;
  const type = params.type === "HOMEWORK" ? "HOMEWORK" : "EXAM";

  const t = await getTranslations("TeacherAssessments");
  const locale = await getLocale();
  // AA12 (T43): every branch the teacher builds at, not only the switcher's pick — the picked row is still found only where it lives.
  const branches = await assessmentBranches(scope.contexts);
  await requireAssessmentSources(scope, branches);
  const teacherAt = (centerId: string) => branches.find((branch) => branch.ctx.center.id === centerId)!;
  // The named branch is asked first; the row is still found only where it really lives.
  const ordered = [
    ...branches.filter((branch) => branch.ctx.center.id === params.branch),
    ...branches.filter((branch) => branch.ctx.center.id !== params.branch),
  ];
  const several = scope.contexts.length > 1;
  const isPrivate = (branch: AssessmentBranch) => branch.ctx.center.kind === "PERSONAL";
  // A workspace is always named: it is never one of the branches in view.
  const placeName = (branch: AssessmentBranch) => (several || isPrivate(branch) ? branchName(branch.ctx.center, locale) : null);
  const readOnlyNotice = (branch: AssessmentBranch) => {
    const reason = assessmentReadOnlyReason(branch, now);
    if (reason === "premiumRequired") return <AssessmentPremiumNotice />;
    return reason ? <FormMessage tone="warning">{t(`errors.${reason}`)}</FormMessage> : null;
  };
  const back = { href: ROUTES.teacherAssessments, label: t("builder.back") };
  const now = new Date();

  // BUG6 (D-BUG6-3): without premium there is nothing to pick — the page says why, and where to subscribe.
  if (!isPremium(scope.user, now) && !params.session && !params.class) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t(type === "HOMEWORK" ? "pick.homeworkTitle" : "pickClass.title")} back={back} />
        <AssessmentPremiumNotice />
      </div>
    );
  }

  // AA12 (T43): one place's sessions for the pickers — its own "today", its history floor.
  const writableSources = branches.filter((branch) => assessmentReadOnlyReason(branch, now) === null);
  const sessionsAt = async (branch: AssessmentBranch) => {
    const today = todayInTimezone(branch.zone, now);
    const recent = addDays(today, -PICKER_RECENT_DAYS);
    const from = branch.history.floor && branch.history.floor > recent ? branch.history.floor : recent;
    const rows = await assessmentSessionChoices(prisma, branch.teacher, { from, to: addDays(today, PICKER_UPCOMING_DAYS) });
    return rows.map((row) => ({ branch, row, upcoming: row.date.getTime() >= today.getTime() }));
  };
  const placeLine = (branch: AssessmentBranch) =>
    t(isPrivate(branch) ? "pick.placeWorkspace" : "pick.placeBranch", { name: branchName(branch.ctx.center, locale) });

  if (type === "HOMEWORK" && !params.session) {
    const all = (await Promise.all(writableSources.map(sessionsAt))).flat();
    const upcoming = all.filter((entry) => entry.upcoming).sort((a, b) => a.row.date.getTime() - b.row.date.getTime() || a.row.startTime.localeCompare(b.row.startTime));
    const past = all.filter((entry) => !entry.upcoming).sort((a, b) => b.row.date.getTime() - a.row.date.getTime() || b.row.startTime.localeCompare(a.row.startTime));
    const item = ({ branch, row }: (typeof all)[number]) => (
      <li key={row.id}>
        <Link
          href={`${ROUTES.teacherAssessmentNew}?type=HOMEWORK&branch=${encodeURIComponent(branch.ctx.center.id)}&session=${encodeURIComponent(row.id)}`}
          className="flex min-h-11 flex-col gap-1 rounded-xl border border-border p-4 transition-ui hover:border-border-strong hover:shadow-card-hover"
          data-pick-session
        >
          <span className="text-sm font-semibold text-text-primary">
            {sessionDisplayName(locale, { classGroup: row.classGroup })} <span className="font-normal text-text-secondary" dir="auto">{placeLine(branch)}</span>
          </span>
          <span className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
            <span>{`${formatDate(row.date, locale)} · ${formatTimeRange(row.startTime, row.endTime, locale)}`}</span>
            {isPrivate(branch) ? <Badge variant="neutral">{t("privateTag")}</Badge> : null}
          </span>
        </Link>
      </li>
    );
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("pick.homeworkTitle")} description={t("pick.homeworkDescription")} back={back} />
        {all.length === 0 ? (
          <Card>
            <CardContent>
              <EmptyState icon={<CalendarDays />} title={t("pick.homeworkEmpty")} description={t("pick.homeworkEmptyHint")} />
            </CardContent>
          </Card>
        ) : (
          <>
            {upcoming.length > 0 ? (
              <Card>
                <CardContent className="flex flex-col gap-3">
                  <h2 className="text-sm font-semibold text-text-primary">{t("pick.upcoming")}</h2>
                  <ul className="flex flex-col gap-3">{upcoming.map(item)}</ul>
                </CardContent>
              </Card>
            ) : null}
            {past.length > 0 ? (
              <Card>
                <CardContent className="flex flex-col gap-3">
                  <h2 className="text-sm font-semibold text-text-primary">{t("pick.recent")}</h2>
                  <ul className="flex flex-col gap-3">{past.map(item)}</ul>
                </CardContent>
              </Card>
            ) : null}
          </>
        )}
      </div>
    );
  }

  if (type === "HOMEWORK") {
    if (!params.session) notFound();
    const hit = await findInBranches(
      ordered.map((branch) => branch.ctx),
      (branchCtx) => findOwnSessionForHomework(prisma, teacherAt(branchCtx.center.id).teacher, params.session!),
    );
    if (!hit) notFound();
    const branch = teacherAt(hit!.ctx.center.id);
    const session = hit!.found;
    const zone = sessionZone(session, branch.zone);
    const { deadline, basis } = await homeworkDeadlineFor(prisma, branch.ctx.center.id, { ...session, classGroupId: session.classGroupId! }, branch.zone);
    const label = sessionDisplayName(locale, { classGroup: session.classGroup });
    const readOnly = readOnlyNotice(branch);
    const entrySessions = readOnly ? undefined : await namedEntrySessions(branch.ctx.center.id, session.classGroupId!, zone, locale, now);
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title={t("builder.newHomeworkTitle")}
          description={[label, `${formatDate(session.date, locale)} · ${formatTimeRange(session.startTime, session.endTime, locale)}`, placeName(branch)]
            .filter(Boolean)
            .join(" · ")}
          back={{
            href: isPrivate(branch) ? ROUTES.teacherWorkspaceSession(branch.ctx.center.id, session.id) : ROUTES.teacherSession(session.id),
            label: t("builder.backToSession"),
          }}
        />
        {readOnly ?? (
          <AssessmentBuilder
            mode="create"
            centerId={branch.ctx.center.id}
            type="HOMEWORK"
            sessionId={session.id}
            zone={zone}
            nowMs={now.getTime()}
            todayIso={dateKey(todayInTimezone(zone, now))}
            deadlineBasis={basis}
            initial={newPayload("HOMEWORK", deadline, zone)}
            entrySessions={entrySessions}
          />
        )}
      </div>
    );
  }

  if (params.class) {
    const hit = await findInBranches(
      ordered.map((branch) => branch.ctx),
      (branchCtx) => findOwnClassForExam(prisma, teacherAt(branchCtx.center.id).teacher, params.class!),
    );
    if (!hit) notFound();
    const branch = teacherAt(hit!.ctx.center.id);
    const label = sessionDisplayName(locale, { classGroup: hit!.found });
    // Z9 (D-Z09 item 2): "Add exam for this session" — the class's own live session, else not found.
    const linked = params.session
      ? await findClassSessionForExam(prisma, branch.teacher, hit!.found.id, params.session)
      : null;
    if (params.session && !linked) notFound();
    const zone = linked ? sessionZone(linked, branch.zone) : branch.zone;
    const readOnly = readOnlyNotice(branch);
    const place = placeName(branch);
    const entrySessions = readOnly ? undefined : await namedEntrySessions(branch.ctx.center.id, hit!.found.id, zone, locale, now);
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title={t("builder.newExamTitle")}
          description={[label, linked ? `${formatDate(linked.date, locale)} · ${formatTimeRange(linked.startTime, linked.endTime, locale)}` : null, place]
            .filter(Boolean)
            .join(" · ")}
          back={
            linked
              ? {
                  href: isPrivate(branch) ? ROUTES.teacherWorkspaceSession(branch.ctx.center.id, linked.id) : ROUTES.teacherSession(linked.id),
                  label: t("builder.backToSession"),
                }
              : back
          }
        />
        {readOnly ?? (
          <AssessmentBuilder
            mode="create"
            centerId={branch.ctx.center.id}
            type="EXAM"
            classGroupId={hit!.found.id}
            sessionId={linked?.id}
            zone={zone}
            nowMs={now.getTime()}
            todayIso={dateKey(todayInTimezone(zone, now))}
            initial={newPayload("EXAM", null, zone)}
            entrySessions={entrySessions}
          />
        )}
      </div>
    );
  }

  // BUG7 (D-BUG7-3): attached to one of the teacher's own exam sessions.
  if (params.session) {
    const hit = await findInBranches(
      ordered.map((branch) => branch.ctx),
      (branchCtx) => findOwnExamSession(prisma, teacherAt(branchCtx.center.id).teacher, params.session!),
    );
    if (!hit) notFound();
    const branch = teacherAt(hit!.ctx.center.id);
    const session = hit!.found;
    const attached = session.onlineExam;
    if (attached && attached.teacherMembershipId === branch.teacher.membershipId) {
      return redirect({ href: ROUTES.teacherAssessment(attached.id), locale });
    }
    const zone = sessionZone(session, branch.zone);
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title={t("builder.newExamTitle")}
          description={[
            sessionDisplayName(locale, assessmentPlaceLabel({ classGroup: session.classGroup, examSession: session })),
            sessionWhen(session, locale),
            placeName(branch),
          ]
            .filter(Boolean)
            .join(" · ")}
          back={{ href: ROUTES.teacherSession(session.id), label: t("builder.backToSession") }}
        />
        {attached ? (
          <FormMessage tone="warning">{t("examSession.takenByOther")}</FormMessage>
        ) : (
          readOnlyNotice(branch) ?? (
            <>
              <FormMessage tone="info">{t("examSession.onlyCheckedIn")}</FormMessage>
              <AssessmentBuilder
                mode="create"
                centerId={branch.ctx.center.id}
                type="EXAM"
                sessionId={session.id}
                zone={zone}
                nowMs={now.getTime()}
                todayIso={dateKey(todayInTimezone(zone, now))}
                initial={newPayload("EXAM", null, zone, {
                  start: sessionInstant(session, "start", zone),
                  end: sessionInstant(session, "end", zone),
                })}
              />
            </>
          )
        )}
      </div>
    );
  }

  // Choose the class first — the teacher's own active classes at each granting branch.
  // W9: a read-only workspace (lapsed, archived) offers no class to start from.
  // AA12 (T43): each with its place, and its next sessions to link the exam to (optional, D-W02).
  const perBranch = await Promise.all(
    writableSources.map(async (branch) => ({
      branch,
      classes: await scoped(branch.ctx).classGroups.list({ teacherId: branch.ctx.user.id, active: true }),
      // BUG7: an exam session is offered on its own, above — an exam on one is attached to it.
      sessions: (await sessionsAt(branch)).filter((entry) => entry.upcoming && entry.row.kind !== "EXAM"),
      examSessions: isPrivate(branch)
        ? []
        : await examSessionOptions({ teacher: branch.teacher, zone: branch.zone, floor: branch.history.floor }, locale, now),
    })),
  );
  const examPicks = perBranch.flatMap(({ branch, examSessions }) =>
    examSessions.map((session) => ({
      ...session,
      place: placeLine(branch),
      href: `${ROUTES.teacherAssessmentNew}?type=EXAM&branch=${encodeURIComponent(branch.ctx.center.id)}&session=${encodeURIComponent(session.id)}`,
    })),
  );
  const choices = perBranch.flatMap(({ branch, classes, sessions }) =>
    classes.map((classGroup) => ({
      branch,
      classGroup,
      next: sessions.filter((entry) => entry.row.classGroupId === classGroup.id).slice(0, 3),
    })),
  );
  const examHref = (branch: AssessmentBranch, classId: string, sessionId?: string) =>
    `${ROUTES.teacherAssessmentNew}?type=EXAM&branch=${encodeURIComponent(branch.ctx.center.id)}&class=${encodeURIComponent(classId)}${sessionId ? `&session=${encodeURIComponent(sessionId)}` : ""}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("pickClass.title")} description={t("pickClass.description")} back={back} />
      <ExamSessionPicks picks={examPicks} />
      <Card>
        <CardContent>
          {choices.length === 0 ? (
            <EmptyState icon={<BookOpen />} title={t("pickClass.empty")} />
          ) : (
            <ul className="flex flex-col gap-3">
              {choices.map(({ branch, classGroup, next }) => (
                <li key={classGroup.id} className="flex flex-col gap-2 rounded-xl border border-border p-4" data-pick-class>
                  <Link
                    href={examHref(branch, classGroup.id)}
                    className="flex min-h-11 flex-col gap-1 rounded-lg transition-ui hover:text-brand"
                  >
                    <span className="text-sm font-semibold text-text-primary">
                      {sessionDisplayName(locale, { classGroup })} <span className="font-normal text-text-secondary" dir="auto">{placeLine(branch)}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                      <span>{t("pick.wholeClass")}</span>
                      {isPrivate(branch) ? <Badge variant="neutral">{t("privateTag")}</Badge> : null}
                    </span>
                  </Link>
                  {next.length > 0 ? (
                    <div className="flex flex-col gap-2 border-t border-border pt-2">
                      <p className="text-xs text-text-secondary">{t("pick.forSession")}</p>
                      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                        {next.map(({ row }) => (
                          <Link
                            key={row.id}
                            href={examHref(branch, classGroup.id, row.id)}
                            className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-xs text-text-primary transition-ui hover:border-border-strong md:min-h-10"
                          >
                            {`${formatDate(row.date, locale)} · ${formatTimeRange(row.startTime, row.endTime, locale)}`}
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
