import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { StudentSessionView } from "@/components/student/session-detail";
import { requireParentUser } from "@/lib/auth/tenant";
import { childSessionPayments } from "@/lib/db/child-money";
import { prisma } from "@/lib/db/client";
import { teacherDisplayNames } from "@/lib/db/discover";
import { studentNotebook } from "@/lib/db/notebook-homework";
import { studentSessionAt } from "@/lib/db/student-session";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/**
 * One of a child's sessions, read only (BUG5, note 29): the page the child
 * opens, for a record this parent may see. `?child=` must name one of
 * `requireParentUser()`'s options — the records GO3B opens to this parent
 * (`activeChildLinks`) — and is never replaced by another child: a record that
 * closed reads "not found", like one that never existed.
 */
export default async function ParentSessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const [session, { sessionId }, { child }, locale] = await Promise.all([requireParentUser(), params, searchParams, getLocale()]);
  const selected = session.children.find((option) => option.studentProfileId === child?.trim());
  if (!selected) return notFound();
  const { centerId, studentProfileId, onlyTeachers } = selected;
  const now = new Date();
  const detail = await studentSessionAt(prisma, centerId, sessionId, { studentProfileId, onlyTeachers }, now);
  if (!detail) notFound();
  if ("movedTo" in detail) return redirect({ href: ROUTES.parentSession(detail.movedTo, studentProfileId), locale });

  const [t, names, payments, notebook] = await Promise.all([
    getTranslations("StudentSession"),
    teacherDisplayNames(prisma, centerId, [detail.teacherId], locale),
    childSessionPayments(prisma, centerId, studentProfileId, [detail.sessionId], onlyTeachers),
    studentNotebook(prisma, centerId, studentProfileId, { now, sessionId: detail.sessionId, part: onlyTeachers }),
  ]);
  return (
    <StudentSessionView
      detail={detail}
      notebook={notebook}
      teacherName={names.get(detail.teacherId) ?? "—"}
      payment={payments.get(detail.sessionId) ?? null}
      showMoney
      childName={selected.childName}
      examHref={(id) => `${ROUTES.parentAssessment(id)}?child=${encodeURIComponent(studentProfileId)}`}
      back={{ href: `${ROUTES.parentHome}?child=${encodeURIComponent(studentProfileId)}`, label: t("back") }}
    />
  );
}
