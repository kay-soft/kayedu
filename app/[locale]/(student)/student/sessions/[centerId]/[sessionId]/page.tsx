import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { studentBranches } from "@/app/[locale]/(student)/student/assessments/scope";
import { StudentSessionView } from "@/components/student/session-detail";
import { requireStudentUser } from "@/lib/auth/tenant";
import { childSessionPayments } from "@/lib/db/child-money";
import { prisma } from "@/lib/db/client";
import { teacherDisplayNames } from "@/lib/db/discover";
import { studentSessionAt } from "@/lib/db/student-session";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/**
 * One of the student's own sessions (BUG5, note 29): when, where, who teaches,
 * the note for students, their own status, the time they checked in and what
 * they paid. Opened from the schedule, the calendar and a class page. The
 * record is the student's own at that branch or workspace
 * (`studentBranches`, as My classes and the exams read it); where they only
 * asked to join they have none, and only their own booking opens it. Anything
 * that is not their session is a 404.
 */
export default async function StudentSessionPage({ params }: { params: Promise<{ centerId: string; sessionId: string }> }) {
  const session = await requireStudentUser();
  const [{ centerId, sessionId }, locale, places] = await Promise.all([
    params,
    getLocale(),
    studentBranches(session.user.id),
  ]);
  const studentProfileId = places.find((place) => place.ctx.center.id === centerId)?.student.studentProfileId ?? null;
  const detail = await studentSessionAt(prisma, centerId, sessionId, { studentProfileId, studentUserId: session.user.id }, new Date());
  if (!detail) notFound();
  if ("movedTo" in detail) return redirect({ href: ROUTES.studentSession(centerId, detail.movedTo), locale });

  // W8c (D-W40 item 10): a student is shown no money in a private class.
  const showMoney = !detail.privateClass;
  const [t, names, payments] = await Promise.all([
    getTranslations("StudentSession"),
    teacherDisplayNames(prisma, centerId, [detail.teacherId], locale),
    showMoney && studentProfileId ? childSessionPayments(prisma, centerId, studentProfileId, [detail.sessionId]) : null,
  ]);
  return (
    <StudentSessionView
      detail={detail}
      teacherName={names.get(detail.teacherId) ?? "—"}
      payment={payments?.get(detail.sessionId) ?? null}
      showMoney={showMoney}
      examHref={ROUTES.studentAssessment}
      back={{ href: ROUTES.studentSchedule, label: t("back") }}
    />
  );
}
