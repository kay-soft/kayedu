import { ClipboardPen, DoorOpen, MessageSquareText } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { childPaymentText } from "@/components/parent/child-payment-text";
import { DetailRow } from "@/components/shared/field";
import { LinkButton } from "@/components/shared/link-button";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
import { PageHeader } from "@/components/shared/page-header";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { SessionNotebook } from "@/components/student/notebook-homework";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { branchName } from "@/lib/branch-name";
import type { ChildPayment } from "@/lib/db/child-money";
import type { NotebookItem } from "@/lib/db/notebook-homework";
import type { StudentSessionDetail } from "@/lib/db/student-session";
import { formatClockTime, formatDay, formatFullDate, formatTime, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { optionalKind, sessionDisplayName } from "@/lib/session-label";

const STATUS_BADGE = { PRESENT: "success", LATE: "warning", ABSENT: "danger", NOT_MARKED: "neutral" } as const;
const PHASE_BADGE = { UPCOMING: "info", LIVE: "success", ENDED: "neutral" } as const;

/**
 * One session, for the student in it and for a parent the record is open to
 * (BUG5, note 29) — one component, so the two can never differ but in the
 * money: a student is shown none in a private class (D-W40), a parent is (AA14).
 * Read only, and nothing about anyone else.
 */
export async function StudentSessionView({
  detail,
  notebook,
  teacherName,
  payment,
  showMoney,
  childName,
  examHref,
  back,
}: {
  detail: StudentSessionDetail;
  /** ADD1: the notebook homework for this session and given in it, with their own tick. */
  notebook: NotebookItem[];
  teacherName: string;
  /** Their own payment for this session; null when none is recorded. */
  payment: ChildPayment | null;
  showMoney: boolean;
  /** Parent only: whose session it is. */
  childName?: string;
  /** An exam or homework's page for the reader: BUG7's, for a student who is checked in, and (ADD5) one this session requires. */
  examHref: (id: string) => string;
  back: { href: string; label: string };
}) {
  const t = await getTranslations("StudentSession");
  const tAttendance = await getTranslations("Sessions.attendance");
  const tPayment = await getTranslations("ParentPortal");
  const tEntry = await getTranslations("RequiredEntry");
  const locale = await getLocale();
  const place = branchName(detail.center, locale);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={sessionDisplayName(locale, detail.session)}
        description={childName ? t("childAt", { child: childName, place }) : place}
        back={back}
        meta={
          <>
            {detail.cancelled ? (
              <Badge variant="danger">{t("cancelled")}</Badge>
            ) : detail.place === "REQUESTED" ? (
              <Badge variant="warning">{t("requested")}</Badge>
            ) : (
              <Badge variant={PHASE_BADGE[detail.phase]}>{t(`phase.${detail.phase}`)}</Badge>
            )}
            <SessionKindBadge kind={optionalKind(detail)} />
            {detail.privateClass ? <Badge variant="neutral">{t("privateClass")}</Badge> : null}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <Card>
          <CardHeader>
            <CardTitle>{t("whenAndWhere")}</CardTitle>
          </CardHeader>
          <CardContent>
            <DetailRow label={t("date")} value={formatFullDate(detail.date, locale)} />
            <DetailRow label={t("time")} value={formatTimeRange(detail.startTime, detail.endTime, locale)} />
            {detail.movedFrom ? (
              <DetailRow
                label={t("movedFrom")}
                value={t("movedFromValue", {
                  date: formatDay(detail.movedFrom.date, locale),
                  time: formatTime(detail.movedFrom.startTime, locale),
                })}
              />
            ) : null}
            {detail.privateClass ? null : <DetailRow label={t("room")} value={detail.roomName ?? t("noRoom")} />}
            <DetailRow label={t("teacher")} value={teacherName} />
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          {detail.status === null ? null : (
            <Card>
              <CardHeader>
                <CardTitle>{t(childName ? "attendanceOf" : "attendance")}</CardTitle>
              </CardHeader>
              <CardContent>
                <DetailRow label={t("status")}>
                  <Badge variant={STATUS_BADGE[detail.status]}>
                    {detail.status === "NOT_MARKED" ? t("notMarked") : tAttendance(detail.status)}
                  </Badge>
                </DetailRow>
                {detail.notLetIn ? <NotLetInNote type={detail.notLetIn} className="pb-2" /> : null}
                <DetailRow label={t("cameAs")} value={t(`place.${detail.place}`)} />
                {detail.checkedInAt ? (
                  <DetailRow label={t("checkedInAt")} value={formatClockTime(detail.checkedInAt, locale, detail.timeZone)} />
                ) : null}
                {showMoney ? (
                  <DetailRow label={t("paid")} value={payment ? childPaymentText(payment, tPayment, locale) : t("notPaid")} />
                ) : null}
              </CardContent>
            </Card>
          )}

          {/* ADD5 (D-ADD5-10): the online homework and exams this session asks for, with their own "done". */}
          {detail.required.length > 0 ? (
            <Card data-required-to-enter>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <DoorOpen className="size-4 shrink-0 text-text-muted" aria-hidden />
                  {tEntry("forThisSession")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col divide-y divide-border">
                  {detail.required.map((item) => (
                    <li key={item.id} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                      <Link
                        href={examHref(item.id)}
                        className="inline-flex min-h-11 min-w-0 items-center rounded-lg font-medium break-words text-brand focus-ring hover:underline"
                      >
                        <bdi>{item.title}</bdi>
                      </Link>
                      <Badge variant={item.done ? "success" : "warning"} className="shrink-0">
                        {tEntry(item.done ? "done" : "notDoneYet")}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          {detail.onlineExam ? (
            <Card data-online-exam>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ClipboardPen className="size-4 text-exam-fg" aria-hidden />
                  {t("onlineExam.title")}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col items-start gap-3">
                <p className="text-sm text-text-secondary">
                  {t(detail.onlineExam.id === null ? "onlineExam.closed" : childName ? "onlineExam.openParent" : "onlineExam.open")}
                </p>
                {detail.onlineExam.id === null ? null : (
                  <LinkButton href={examHref(detail.onlineExam.id)} variant={childName ? "outline" : "default"} className="w-full sm:w-fit">
                    {t(childName ? "onlineExam.see" : "onlineExam.go")}
                  </LinkButton>
                )}
              </CardContent>
            </Card>
          ) : null}

          {notebook.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>{t("notebook")}</CardTitle>
              </CardHeader>
              <CardContent>
                <SessionNotebook items={notebook} sessionId={detail.sessionId} />
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>{t("note")}</CardTitle>
            </CardHeader>
            <CardContent>
              {detail.note ? (
                <p dir="auto" className="flex items-start gap-2 text-sm break-words whitespace-pre-line text-text-primary">
                  <MessageSquareText className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
                  <span className="min-w-0">{detail.note}</span>
                </p>
              ) : (
                <p className="text-sm text-text-secondary">{t("noNote")}</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
