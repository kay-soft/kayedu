import type { Notification, NotificationKind } from "@prisma/client";
import { getTranslations } from "next-intl/server";

import { branchName, orgName } from "@/lib/branch-name";
import { closedAssessmentCounts } from "@/lib/db/closed-assessments";
import { loadNotificationSubjects, type NotificationSession } from "@/lib/db/notifications";
import { requiredEntryCounts } from "@/lib/db/required-entry";
import { prisma } from "@/lib/db/client";
import { formatDateTime, formatDay, formatNumber, formatPercent, formatRelativeTime, formatTime, formatTimeRange } from "@/lib/format";
import { billingToday } from "@/lib/billing";
import { dayMarker } from "@/lib/scheduling";
import { ACCESS_CHANGE_VALUES, isClosedNotice, isIdsOnlyPayload } from "@/lib/notifications/kinds";
import { announcementTextFor } from "@/lib/announcements";
import { catalogLabel } from "@/lib/catalog";
import { schoolYearLabel } from "@/lib/school-year";
import { keptExamTimes } from "@/lib/session-hours";
import { assessmentPlaceLabel, sessionDisplayName } from "@/lib/session-label";
import { displayName } from "@/lib/person-name";

/** One notice as the bell's panel and the inbox page show it — already in the reader's language. */
export type PresentedNotification = {
  id: string;
  kind: NotificationKind;
  text: string;
  /**
   * Y22: a second paragraph under the sentence — an announcement's body, in
   * the language its title was picked in (`lang`), shown whole in the inbox
   * and clamped in the bell's panel.
   */
  detail?: { text: string; lang: "ar" | "en" };
  /** D-BUG2-9: requests were closed, nobody refused this one — not drawn as a refusal. */
  closed?: boolean;
  /** "5 minutes ago" / a date from a week on. */
  time: string;
  /** ISO, for `<time dateTime>`. */
  createdAt: string;
  unread: boolean;
};

type AccessRole = Exclude<(typeof ACCESS_CHANGE_VALUES)[number], "removed">;
const isAccessRole = (value: string): value is AccessRole =>
  value !== "removed" && (ACCESS_CHANGE_VALUES as readonly string[]).includes(value);

/** A teacher's title in a sentence of the other script: isolated, so it cannot reorder what surrounds it. */
const isolate = (text: string) => `${String.fromCodePoint(0x2068)}${text}${String.fromCodePoint(0x2069)}`;

/**
 * Renders a page of notices at read time (W1, decision 2): the text is the
 * kind's next-intl message, filled with **current** names loaded from the
 * row's ids (`loadNotificationSubjects`), so a renamed class or branch shows
 * its new name and nothing personal was ever stored. An entity that no longer
 * exists reads as "—" rather than hiding the notice.
 */
export async function presentNotifications(
  rows: readonly Notification[],
  locale: string,
  now: Date = new Date(),
): Promise<PresentedNotification[]> {
  if (rows.length === 0) return [];
  const [t, tRoles, subjects, closedCounts, entryCounts] = await Promise.all([
    // The locale is explicit: the bell's panel renders this from a Server Action.
    getTranslations({ locale, namespace: "Notifications" }),
    getTranslations({ locale, namespace: "Roles" }),
    loadNotificationSubjects(prisma, rows, locale),
    // ADD2 (D-ADD2-8): "6 of 24 did not hand it in", counted now.
    closedAssessmentCounts(prisma, rows, now),
    // ADD5 (D-ADD5-9): "18 of 24 did it", counted now too.
    requiredEntryCounts(prisma, rows, now),
  ]);
  const fallback = t("fallback");
  const today = billingToday(now);
  const billingDate = (day: string | undefined) => (day ? formatDay(dayMarker(day), locale) : fallback);

  const sessionParts = (session: NotificationSession | undefined) =>
    session
      ? {
          name: sessionDisplayName(locale, session),
          date: formatDay(session.date, locale),
          time: formatTimeRange(session.startTime, session.endTime, locale),
          starts: formatTime(session.startTime, locale),
        }
      : { name: fallback, date: fallback, time: fallback, starts: fallback };

  /** ADD2: the child as this notice's own branch has them on file. */
  const childOf = (row: Notification, payload: Record<string, string>) => {
    const name = subjects.studentRecords.get(`${row.centerId}:${payload.studentProfileId}`);
    return name ? isolate(name) : fallback;
  };

  return rows.map((row) => {
    const payload = isIdsOnlyPayload(row.kind, row.payload) ? row.payload : {};
    const branchRow = row.centerId ? subjects.branches.get(row.centerId) : undefined;
    const branch = branchRow ? branchName(branchRow, locale) : fallback;
    let text: string;
    let detail: PresentedNotification["detail"];
    const closed = isClosedNotice(row);
    switch (row.kind) {
      case "ENROLLMENT_APPROVED":
      case "ENROLLMENT_DECLINED": {
        const classGroup = payload.classGroupId ? subjects.classes.get(payload.classGroupId) : undefined;
        const className = classGroup ? sessionDisplayName(locale, { classGroup }) : fallback;
        text = closed ? t("enrolmentClosed", { branch, className }) : t(`kinds.${row.kind}`, { branch, className });
        break;
      }
      case "BOOKING_APPROVED":
      case "BOOKING_DECLINED":
      case "SESSION_CANCELLED": {
        const session = sessionParts(subjects.sessions.get(payload.sessionId ?? ""));
        const values = { branch, className: session.name, date: session.date, time: session.time };
        text = closed ? t("bookingClosed", values) : t(`kinds.${row.kind}`, values);
        break;
      }
      case "SESSION_RESCHEDULED": {
        const from = sessionParts(subjects.sessions.get(payload.sessionId ?? ""));
        const to = sessionParts(subjects.sessions.get(payload.newSessionId ?? ""));
        // AA6 (D-AA6-7): the same session with new hours — its time as it is now.
        if (payload.sessionId && payload.sessionId === payload.newSessionId) {
          text = t("sessionHoursChanged", { branch, className: to.name, date: to.date, time: to.time });
          break;
        }
        text = t("kinds.SESSION_RESCHEDULED", {
          branch,
          className: from.name,
          oldDate: from.date,
          oldTime: from.time,
          newDate: to.date,
          newTime: to.time,
        });
        break;
      }
      // W3b (D-W32): the assessment's current title, class and times, so a rename
      // or an extension shows. In the session's frozen timezone, else the branch's.
      case "ASSESSMENT_PUBLISHED":
      case "ASSESSMENT_EXTENDED":
      case "ASSESSMENT_OPENS_SOON":
      case "ASSESSMENT_DUE_SOON":
      // AA11 (D-AA11-9): the essays are marked — the same title, class and branch.
      case "ASSESSMENT_GRADED": {
        const assessment = subjects.assessments.get(payload.assessmentId ?? "");
        const zone = assessment?.session?.timezone ?? branchRow?.timeZone;
        const when = (at: Date | null | undefined) => (at && zone ? formatDateTime(at, locale, zone) : fallback);
        text = t(`kinds.${row.kind}`, {
          type: assessment?.type ?? "other",
          title: assessment ? isolate(assessment.title) : fallback,
          className: assessment ? sessionDisplayName(locale, assessmentPlaceLabel(assessment)) : fallback,
          branch,
          start: when(assessment?.windowStart),
          end: when(assessment?.type === "EXAM" ? assessment.windowEnd : assessment?.deadline),
        });
        break;
      }
      // FIX1 (D-FIX1-3): the session's time as it is now, and when its exam is open.
      case "EXAM_TIMES_KEPT": {
        const about = subjects.sessions.get(payload.sessionId ?? "");
        const session = sessionParts(about);
        const exam = subjects.assessments.get(payload.assessmentId ?? "");
        const zone = exam?.session?.timezone ?? branchRow?.timeZone;
        const times =
          about && zone && exam?.windowStart && exam.windowEnd
            ? keptExamTimes({ windowStart: exam.windowStart, windowEnd: exam.windowEnd }, about.date, zone, locale)
            : { start: fallback, end: fallback };
        text = t("kinds.EXAM_TIMES_KEPT", {
          className: session.name,
          branch,
          date: session.date,
          time: session.time,
          title: exam ? isolate(exam.title) : fallback,
          ...times,
        });
        break;
      }
      // ADD2 (D-ADD2): a child's day, for their parent. The name is the one on
      // that branch's own record, which the parent's link opens, so it says
      // nothing about any other branch.
      case "CHILD_ABSENT":
      case "CHILD_NOTEBOOK_NOT_DONE":
      case "CHILD_SESSION_CANCELLED":
      case "CHILD_SESSION_MOVED": {
        const student = childOf(row, payload);
        const from = sessionParts(subjects.sessions.get(payload.sessionId ?? ""));
        const about = { student, branch, className: from.name, date: from.date };
        if (row.kind !== "CHILD_SESSION_MOVED") {
          // ADD5 (D-ADD5-8): they came. The parent is told that, and why they were not let in.
          const notLetIn = row.kind === "CHILD_ABSENT" ? subjects.notLetIn.get(`${payload.sessionId}:${payload.studentProfileId}`) : undefined;
          text = notLetIn
            ? t("childNotLetIn", { ...about, time: from.starts, type: notLetIn })
            : t(`kinds.${row.kind}`, { ...about, time: row.kind === "CHILD_ABSENT" ? from.starts : from.time });
          break;
        }
        const to = sessionParts(subjects.sessions.get(payload.newSessionId ?? ""));
        text =
          payload.sessionId && payload.sessionId === payload.newSessionId
            ? t("childSessionHoursChanged", { ...about, time: to.time })
            : t("kinds.CHILD_SESSION_MOVED", { ...about, oldDate: from.date, oldTime: from.time, newDate: to.date, newTime: to.time });
        break;
      }
      // …and never the score: the notice says that the result is there.
      case "CHILD_HOMEWORK_MISSED":
      case "CHILD_RESULT_OUT":
      // ADD2 (D-ADD2-8): the teacher's own, and how many did not hand it in.
      case "ASSESSMENT_CLOSED": {
        const assessment = subjects.assessments.get(payload.assessmentId ?? "");
        const zone = assessment?.session?.timezone ?? branchRow?.timeZone;
        const closes = assessment?.type === "EXAM" ? assessment.windowEnd : assessment?.deadline;
        const about = {
          type: assessment?.type ?? "other",
          title: assessment ? isolate(assessment.title) : fallback,
          className: assessment ? sessionDisplayName(locale, assessmentPlaceLabel(assessment)) : fallback,
          branch,
          end: closes && zone ? formatDateTime(closes, locale, zone) : fallback,
        };
        if (row.kind !== "ASSESSMENT_CLOSED") {
          text = t(`kinds.${row.kind}`, { ...about, student: childOf(row, payload) });
          break;
        }
        const { eligible, missed } = closedCounts.get(payload.assessmentId ?? "") ?? { eligible: 0, missed: 0 };
        text = t("kinds.ASSESSMENT_CLOSED", {
          ...about,
          who: eligible === 0 ? "nobody" : missed === 0 ? "everyone" : "some",
          missed: formatNumber(missed, locale),
          eligible: formatNumber(eligible, locale),
        });
        break;
      }
      // ADD5 (D-ADD5-9): the teacher's own session, and how many did what it asked for.
      case "REQUIRED_ENTRY_CLOSED": {
        const session = sessionParts(subjects.sessions.get(payload.sessionId ?? ""));
        const counts = entryCounts.get(payload.sessionId ?? "") ?? { of: 0, did: 0, letIn: 0, notLetIn: 0 };
        text = t("kinds.REQUIRED_ENTRY_CLOSED", {
          className: session.name,
          branch,
          date: session.date,
          did: formatNumber(counts.did, locale),
          of: formatNumber(counts.of, locale),
          letIn: counts.letIn,
          letInText: formatNumber(counts.letIn, locale),
          notLetIn: counts.notLetIn,
          notLetInText: formatNumber(counts.notLetIn, locale),
        });
        break;
      }
      // W8b (D-W39 item 7): the workspace's current name and its teacher's.
      case "WORKSPACE_INVITATION": {
        const teacher = row.centerId ? subjects.workspaceTeachers.get(row.centerId) : undefined;
        text = t("kinds.WORKSPACE_INVITATION", {
          teacher: teacher ? isolate(teacher) : fallback,
          workspace: branchRow ? isolate(branchName(branchRow, locale)) : fallback,
        });
        break;
      }
      // Y2 (D-Y02): "You no longer have access to <branch>" or "Your role at
      // <branch> is now <role>" — the same sentence the toast shows.
      case "ACCESS_CHANGED": {
        const access = payload.access;
        const role = access && isAccessRole(access) ? access : null;
        text = t("kinds.ACCESS_CHANGED", {
          access: role ? "role" : "removed",
          branch,
          role: role ? tRoles(role) : fallback,
        });
        break;
      }
      // Y18 (D-Y18): "The 2025/26 school year (Egyptian National) has ended…" —
      // the system's current name; the grades are named by the dialog and Study details.
      case "GRADE_YEAR_END": {
        const system = payload.systemId ? subjects.educationSystems.get(payload.systemId) : undefined;
        const yearKey = Number(payload.yearKey);
        text = t("kinds.GRADE_YEAR_END", {
          year: Number.isInteger(yearKey) && yearKey > 0 ? schoolYearLabel(yearKey) : fallback,
          system: system ? catalogLabel(locale, system) : fallback,
        });
        break;
      }
      // Y21 (D-Y21): billing reminders — the organization's current name (or
      // the teacher's), and the period's day; "is due" / "was due" by today.
      case "BILLING_ORG_DUE_SOON":
      case "BILLING_ORG_OVERDUE":
      case "SUBSCRIPTION_DUE_SOON":
      case "SUBSCRIPTION_OVERDUE": {
        const organization = payload.organizationId ? subjects.organizations.get(payload.organizationId) : undefined;
        text = t(`kinds.${row.kind}`, {
          organization: organization ? isolate(orgName(organization, locale)) : fallback,
          date: billingDate(payload.day),
          when: payload.day && payload.day < today ? "past" : "future",
        });
        break;
      }
      case "BILLING_PREMIUM_DUE_SOON":
      case "BILLING_PREMIUM_OVERDUE": {
        const account = payload.userId ? subjects.accounts.get(payload.userId) : undefined;
        text = t(`kinds.${row.kind}`, {
          teacher: account ? isolate(displayName(account, locale)) : fallback,
          date: billingDate(payload.day),
          when: payload.day && payload.day < today ? "past" : "future",
        });
        break;
      }
      case "PREMIUM_ENDING_SOON":
      case "PREMIUM_ENDED": {
        text = t(`kinds.${row.kind}`, { date: billingDate(payload.day) });
        break;
      }
      // FIX2 (D-FIX2-7): how much of that day's codes is used — a percentage and nothing else.
      case "PHONE_CODES_USED":
        text = t(`kinds.${row.kind}`, { level: payload.level, percent: formatPercent(Number(payload.level), locale), date: billingDate(payload.day) });
        break;
      // GO2 (D-GO2): the reader's own sign-in — nothing to fill in.
      case "PASSWORD_RESET":
      case "PHONE_REMOVED": {
        text = t(`kinds.${row.kind}`);
        break;
      }
      // Z13 (D-Z13): "Your account is linked to <branch>'s record" (the
      // person), and "<name> signed up and was linked to their record at
      // <branch>" (the branch's OWNERs and MANAGERs — its own record's name).
      case "ACCOUNT_LINKED": {
        text = t("kinds.ACCOUNT_LINKED", { branch });
        break;
      }
      // GO3 (D-GO3): "<branch> has a record with your phone number", a record
      // the branch took off the reader's account, and a student's new number —
      // the branch's own record's name, as ACCOUNT_LINKED_BRANCH reads it.
      case "PHONE_RECORD_FOUND":
      case "RECORD_UNLINKED": {
        text = t(`kinds.${row.kind}`, { branch });
        break;
      }
      case "STUDENT_NEW_NUMBER": {
        const name = row.centerId && payload.studentProfileId ? subjects.studentRecords.get(`${row.centerId}:${payload.studentProfileId}`) : undefined;
        text = t("kinds.STUDENT_NEW_NUMBER", { name: name ? isolate(name) : fallback, branch });
        break;
      }
      case "ACCOUNT_LINKED_BRANCH": {
        const name = row.centerId && payload.userId ? subjects.linkedPeople.get(`${row.centerId}:${payload.userId}`) : undefined;
        text = t("kinds.ACCOUNT_LINKED_BRANCH", { name: name ? isolate(name) : fallback, branch });
        break;
      }
      // AA9 (D-AA9, T8): a parent phone linked a parent and a child — each is
      // told the other's name, read now (ids only in the row). GO3B: the child's
      // comes from a record the parent can see (D-GO3B-4), and one more branch
      // names that branch alone (D-GO3B-3).
      case "FAMILY_AUTO_LINKED":
      case "FAMILY_BRANCH_OPENED":
      case "FAMILY_AUTO_LINKED_STUDENT":
      case "FAMILY_BRANCH_OPENED_STUDENT": {
        const childId = payload.studentUserId;
        const other = childId ? (subjects.children.get(childId) ?? subjects.accounts.get(childId)) : subjects.accounts.get(payload.parentUserId ?? "");
        text = t(`kinds.${row.kind}`, { name: other ? isolate(displayName(other, locale)) : fallback, branch });
        break;
      }
      // AA10 (T33): "<name> joined <workspace> through your registration link".
      case "WORKSPACE_JOINED": {
        const name = row.centerId && payload.studentProfileId ? subjects.studentRecords.get(`${row.centerId}:${payload.studentProfileId}`) : undefined;
        text = t("kinds.WORKSPACE_JOINED", { name: name ? isolate(name) : fallback, workspace: branchRow ? isolate(branchName(branchRow, locale)) : fallback });
        break;
      }
      // AA14 (U4): a request the branch changed — the teacher is told by when
      // to answer; the branch, whose request it is and what came of it.
      case "REQUEST_CHANGES_PROPOSED":
      case "REQUEST_NEEDS_REVIEW":
      case "REQUEST_TEACHER_DECLINED":
      case "REQUEST_EXPIRED": {
        const request = payload.requestId ? subjects.requests.get(payload.requestId) : undefined;
        text = t(`kinds.${row.kind}`, {
          type: request?.type ?? "other",
          branch,
          teacher: request?.teacher ? isolate(request.teacher) : fallback,
          deadline: request?.confirmBy && branchRow ? formatDateTime(request.confirmBy, locale, branchRow.timeZone) : "none",
        });
        break;
      }
      // BUG5 (note 31): the branch's answer — which kind of request, and under
      // it the session or class it was about, as it is now.
      case "REQUEST_APPROVED":
      case "REQUEST_DECLINED": {
        const request = payload.requestId ? subjects.requests.get(payload.requestId) : undefined;
        text = t(`kinds.${row.kind}`, { type: request?.type ?? "other", branch });
        const slot = request?.session
          ? { day: request.session.date, from: request.session.startTime, to: request.session.endTime }
          : request?.asked
            ? { day: dayMarker(request.asked.date), from: request.asked.startTime, to: request.asked.endTime }
            : null;
        const about = [
          request?.session ? sessionDisplayName(locale, request.session) : request?.classGroup ? sessionDisplayName(locale, { classGroup: request.classGroup }) : null,
          slot ? formatDay(slot.day, locale) : null,
          slot ? formatTimeRange(slot.from, slot.to, locale) : null,
        ].filter(Boolean);
        if (about.length > 0) detail = { text: about.join(" · "), lang: locale === "ar" ? "ar" : "en" };
        break;
      }
      // BUG5 (note 25): the teacher and the student by this branch's own records.
      case "TEACHER_ADDED_TO_CLASS":
      case "TEACHER_REMOVED_FROM_CLASS":
      case "TEACHER_ADDED_TO_SESSION":
      case "TEACHER_REGISTERED_STUDENT": {
        const own = (records: Map<string, string>, id: string | undefined) => (row.centerId && id ? records.get(`${row.centerId}:${id}`) : undefined);
        const teacher = own(subjects.linkedPeople, payload.teacherUserId);
        const student = own(subjects.studentRecords, payload.studentProfileId);
        const classGroup = payload.classGroupId ? subjects.classes.get(payload.classGroupId) : undefined;
        const session = sessionParts(subjects.sessions.get(payload.sessionId ?? ""));
        text = t(`kinds.${row.kind}`, {
          teacher: teacher ? isolate(teacher) : fallback,
          student: student ? isolate(student) : fallback,
          className: classGroup ? sessionDisplayName(locale, { classGroup }) : session.name,
          date: session.date,
          time: session.time,
          branch,
        });
        break;
      }
      // ADD6 (D-ADD6-9): "<teacher> added 40 students to <class>": the teacher and
      // the place by this branch's own records, and never which students.
      case "TEACHER_BROUGHT_STUDENTS":
      case "TEACHER_LINK_USED": {
        const teacher = row.centerId && payload.teacherUserId ? subjects.linkedPeople.get(`${row.centerId}:${payload.teacherUserId}`) : undefined;
        const classGroup = payload.classGroupId ? subjects.classes.get(payload.classGroupId) : undefined;
        const session = sessionParts(subjects.sessions.get(payload.sessionId ?? ""));
        const values = { teacher: teacher ? isolate(teacher) : fallback, className: classGroup ? sessionDisplayName(locale, { classGroup }) : session.name, branch };
        text =
          row.kind === "TEACHER_LINK_USED"
            ? t("kinds.TEACHER_LINK_USED", values)
            : t(payload.sessionId ? "teacherBroughtToSession" : "kinds.TEACHER_BROUGHT_STUDENTS", { ...values, count: Number(payload.count), date: session.date });
        break;
      }
      // …and the teacher's own: who joined their class through their link, by the
      // name on this branch's record.
      case "STUDENT_JOINED_BY_LINK": {
        const student = row.centerId && payload.studentProfileId ? subjects.studentRecords.get(`${row.centerId}:${payload.studentProfileId}`) : undefined;
        const classGroup = payload.classGroupId ? subjects.classes.get(payload.classGroupId) : undefined;
        text = t("kinds.STUDENT_JOINED_BY_LINK", {
          name: student ? isolate(student) : fallback,
          className: classGroup ? sessionDisplayName(locale, { classGroup }) : fallback,
          branch,
        });
        break;
      }
      // ADD7 (D-ADD7-12): "…was cancelled. Tell your private students."
      case "OWN_STUDENTS_SESSION_CANCELLED":
      case "OWN_STUDENTS_SESSION_MOVED": {
        const from = sessionParts(subjects.sessions.get(payload.sessionId ?? ""));
        const about = { branch, className: from.name, date: from.date };
        if (row.kind === "OWN_STUDENTS_SESSION_CANCELLED") {
          text = t("kinds.OWN_STUDENTS_SESSION_CANCELLED", { ...about, time: from.time });
          break;
        }
        const to = sessionParts(subjects.sessions.get(payload.newSessionId ?? ""));
        text =
          payload.sessionId && payload.sessionId === payload.newSessionId
            ? t("ownStudentsHoursChanged", { ...about, time: to.time })
            : t("kinds.OWN_STUDENTS_SESSION_MOVED", { ...about, oldDate: from.date, oldTime: from.time, newDate: to.date, newTime: to.time });
        break;
      }
      // BUG5 (note 26): "You are no longer in <class> at <branch>".
      case "CLASS_REMOVED": {
        const classGroup = payload.classGroupId ? subjects.classes.get(payload.classGroupId) : undefined;
        text = t("kinds.CLASS_REMOVED", { className: classGroup ? sessionDisplayName(locale, { classGroup }) : fallback, branch });
        break;
      }
      // UP2 (D-UP2-2): one student by this branch's own record, or "some of your students".
      case "STUDENTS_LEFT_BRANCH": {
        const student = row.centerId && payload.studentProfileId ? subjects.studentRecords.get(`${row.centerId}:${payload.studentProfileId}`) : undefined;
        text = payload.studentProfileId
          ? t("kinds.STUDENTS_LEFT_BRANCH", { name: student ? isolate(student) : fallback, branch })
          : t("studentsLeftBranch", { branch });
        break;
      }
      // BUG4 (D-BUG4-3): the entry asked for, in the reader's language — the
      // admin's names the branch too.
      case "CATALOG_REQUEST_SENT":
      case "CATALOG_REQUEST_ADDED":
      case "CATALOG_REQUEST_REJECTED":
      case "CATALOG_REQUEST_CHANGES": {
        const entry = payload.catalogRequestId ? subjects.catalogRequests.get(payload.catalogRequestId) : undefined;
        text = t(`kinds.${row.kind}`, { entry: entry ? isolate(catalogLabel(locale, entry)) : fallback, branch });
        break;
      }
      // BUG4 (D-BUG4-6): "<name> is now the Owner of <center>".
      case "OWNER_CHANGED": {
        const owner = payload.userId ? subjects.accounts.get(payload.userId) : undefined;
        const organization = payload.organizationId ? subjects.organizations.get(payload.organizationId) : undefined;
        text = t("kinds.OWNER_CHANGED", {
          name: owner ? isolate(displayName(owner, locale)) : fallback,
          organization: organization ? isolate(orgName(organization, locale)) : fallback,
        });
        break;
      }
      // Y22 (D-Y22): "KayEdu: <title>" with the body under it — the reader's
      // language when the announcement has it, else the other one (isolated).
      case "PLATFORM_ANNOUNCEMENT": {
        const announcement = payload.announcementId ? subjects.announcements.get(payload.announcementId) : undefined;
        if (!announcement) {
          text = t("kinds.PLATFORM_ANNOUNCEMENT", { title: fallback });
          break;
        }
        const picked = announcementTextFor(locale, announcement);
        text = t("kinds.PLATFORM_ANNOUNCEMENT", { title: picked.lang === locale ? picked.title : isolate(picked.title) });
        detail = { text: picked.body, lang: picked.lang };
        break;
      }
    }
    return {
      id: row.id,
      kind: row.kind,
      text,
      ...(detail ? { detail } : {}),
      ...(closed ? { closed } : {}),
      time: formatRelativeTime(row.createdAt, now, locale),
      createdAt: row.createdAt.toISOString(),
      unread: row.readAt === null,
    };
  });
}
