import { saveTeacherStudentNoteAction } from "@/app/[locale]/(teacher)/teacher/sessions/student-note-actions";
import { checkHomeworkAction, giveHomeworkAction } from "@/app/[locale]/(teacher)/teacher/sessions/homework-actions";
import { CheckHomeworkCard, GiveHomeworkCard } from "@/components/shared/notebook-cards";
import { StudentNoteCard } from "@/components/shared/student-note-card";
import { BeforeSessionCard } from "@/components/teacher/before-session";
import { RequiredCard } from "@/components/teacher/required-card";
import { requiredAtSession } from "@/lib/db/required-entry";
import { beforeSession, givenHomework, homeworkToCheck } from "@/lib/db/notebook-homework";
import { studentNoteLock } from "@/lib/db/session-notes";
import { sessionStartsAt } from "@/lib/expected-at";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Clock, Lock } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { loadSessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { SessionReceipt } from "@/app/[locale]/(center)/sessions/[id]/session-receipt";
import { SessionReceiptShort } from "@/app/[locale]/(center)/sessions/[id]/session-receipt-short";
import { LinkedAssessments } from "@/app/[locale]/(teacher)/teacher/assessments/linked-assessments";
import { workspaceCorrectMethodAction } from "@/app/[locale]/(teacher)/teacher/workspaces/method-correction-actions";
import {
  workspaceCheckInAction,
  workspaceCloseSessionAction,
  workspaceRecordPaymentAction,
  workspaceRefundPaymentAction,
  workspaceSetAttendanceAction,
  workspaceVoidPaymentAction,
} from "@/app/[locale]/(teacher)/teacher/workspaces/session-actions";
import {
  WorkspaceEndSessionButton,
  WorkspaceSessionRoster,
  type WorkspaceSessionActions,
} from "@/components/teacher/workspaces/workspace-session-roster";
import { WorkspaceSessionHoursButton } from "@/components/teacher/workspaces/workspace-session-controls";
import { WorkspaceSessionWorkbooks } from "@/components/teacher/workspaces/workspace-session-workbooks";
import { WorkspaceWorkbookScope } from "@/components/teacher/workspaces/workspace-workbook-scope";
import { DetailCard, DetailLayout } from "@/components/shared/detail-layout";
import { DetailRow } from "@/components/shared/field";
import { BackLink } from "@/components/shared/back-link";
import { LinkButton } from "@/components/shared/link-button";
import { ReceiptTabs } from "@/components/shared/receipt-tabs";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { offeredWorkbooks, sessionWorkbookSales, workbookOffers } from "@/lib/db/session-workbooks";
import { examLines, sessionOpenExams } from "@/lib/db/session-exams";
import { workspaceCan } from "@/lib/db/workspaces";
import { closeSessionIfDayOver, sessionTimeZone } from "@/lib/db/session-lifecycle";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { workspaceMethodChange, workspaceSessionDetail, workspaceSessionRoster } from "@/lib/db/workspace-attendance";
import { activeJoinLinks } from "@/lib/db/workspace-join-links";
import { WorkspaceJoinLinkCard } from "@/components/teacher/workspaces/workspace-join-link-card";
import { formatDate, formatDateTime, formatMoney, formatTimeRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, sessionOpenDay, todayInTimezone } from "@/lib/scheduling";
import { scheduledStart } from "@/lib/session-hours";
import { sessionDisplayName, sessionKind } from "@/lib/session-label";

/** The teacher's own actions (W8d: the roster takes its actions from the page). */
const TEACHER_ACTIONS: WorkspaceSessionActions = {
  checkIn: workspaceCheckInAction,
  setAttendance: workspaceSetAttendanceAction,
  record: workspaceRecordPaymentAction,
  voidPayment: workspaceVoidPaymentAction,
  refundPayment: workspaceRefundPaymentAction,
  correctMethod: workspaceCorrectMethodAction,
  close: workspaceCloseSessionAction,
};

const STATUS_BADGE = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("WorkspaceSession");
  return { title: t("metaTitle") };
}

/**
 * One workspace session (W8c, D-W40 item 9; docs/04 §11.37): the roster with
 * check-in, corrections and the money, **End session**, and the receipt —
 * the branches' own `SessionReceipt` over `loadSessionReceiptView`, with the
 * split shown (collected, the teacher's 100%, the centre's 0 EGP) and the
 * Present / Late / Absent counts. Resolved for the workspace's **owner** only
 * (`getWorkspaceContext`); a session of another workspace, or one older than
 * the teacher's own window (`teacherPortalHistoryFloor`), is not-found. The
 * end-of-day lazy close runs on read (R2) — it is the system's close, so it
 * runs whether or not the workspace takes writes (D-W40). No settlement verb
 * exists here (D-W24).
 *
 * Z8 (D-Z08 items 3, 5): the session's **Workbooks** — what it offers (its
 * class's own products and those attached to it), Attach / Remove, **Sell
 * workbook** (today's open session only) and its sales with Void — and the
 * roster's Record payment with the "Bought …" rows, all in the owner's
 * workspace scope at the forced 0 cut.
 */
export default async function WorkspaceSessionPage({ params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id, sessionId } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const centerId = ctx.center.id;
  await closeSessionIfDayOver(prisma, centerId, sessionId);
  const session = await workspaceSessionDetail(prisma, centerId, sessionId);
  const floor = teacherPortalHistoryFloor(ctx);
  if (!session || (floor && session.date < floor)) notFound();

  const [t, tStatus, tSessions, tClosure, locale] = await Promise.all([
    getTranslations("WorkspaceSession"),
    getTranslations("Sessions.status"),
    getTranslations("Sessions"),
    getTranslations("Sessions.closure"),
    getLocale(),
  ]);
  const timeZone = sessionTimeZone(session, centreTimeZone(ctx.settings));
  const displayStatus = deriveSessionDisplayStatus(session, new Date(), timeZone);
  const closed = session.closedAt !== null;
  const readOnly = closed || displayStatus === "CANCELLED" || displayStatus === "RESCHEDULED";
  const writable = workspaceOffersWrites(ctx);
  const canManageWorkbooks = writable && !readOnly && workspaceCan(ctx, "workspace.workbooks.manage");
  // AA5: a session added after its date is "today's" on the day it was added.
  const sessionToday = dateKey(sessionOpenDay(session, timeZone)) === dateKey(todayInTimezone(timeZone));
  const mayChangeMethod = writable && workspaceCan(ctx, "workspace.payments.manage");
  const canSellWorkbooks = mayChangeMethod && !readOnly && sessionToday;
  const [rows, receipt, offered, workbookSales, ownProducts, joinLinks, openExams] = await Promise.all([
    workspaceSessionRoster(prisma, centerId, session, readOnly),
    loadSessionReceiptView(centerId, session, timeZone),
    offeredWorkbooks(prisma, centerId, session),
    sessionWorkbookSales(prisma, centerId, session.id),
    // AA8 (D-AA8-4): workbooks only — a codes product is never attached to a session.
    canManageWorkbooks ? scoped(ctx).workbooks.list({ active: true, kind: "WORKBOOK" }) : Promise.resolve([]),
    // AA10 (T33): the session's registration links that still work.
    activeJoinLinks(prisma, centerId, { sessionId }),
    // FIX1 — the online exams that Change hours leaves alone.
    sessionOpenExams(prisma, centerId, session.id, new Date(), { drafts: true }),
  ]);
  const { methods, sales: saleMethods } = await workspaceMethodChange(prisma, centerId, workbookSales, mayChangeMethod);
  // A link can be made until the session starts (the server re-checks).
  const canShareLink = writable && displayStatus === "SCHEDULED" && workspaceCan(ctx, "workspace.students.manage");
  const offers = canSellWorkbooks ? workbookOffers(offered) : [];
  const canEnd = writable && !readOnly && displayStatus === "LIVE";
  const canChangeHours =
    writable && (displayStatus === "SCHEDULED" || displayStatus === "LIVE") && workspaceCan(ctx, "workspace.sessions.manage");
  const priceLabel = formatMoney(session.priceSnapshot, locale);

  // ADD1 (D-ADD1-2): notebook homework is free, so only an archived workspace is read-only here — not one whose premium ended.
  const now = new Date();
  const mayWriteHomework = !ctx.workspace.archivedAt && workspaceCan(ctx, "workspace.sessions.manage");
  const [given, check, before, required] = await Promise.all([
    givenHomework(prisma, centerId, session.id, now),
    homeworkToCheck(prisma, centerId, session.id, { floor, now }),
    displayStatus === "SCHEDULED" || displayStatus === "LIVE"
      ? beforeSession(prisma, { centerId, sessionId: session.id, teacherUserId: ctx.user.id, assessments: true, floor, now })
      : null,
    // ADD5 (D-ADD5-9): what this session requires, and who did not do it.
    requiredAtSession(prisma, centerId, session.id, now),
  ]);
  const homeworkPlace = { centerId, sessionId: session.id };

  const receiptCard = (
    <DetailCard title={t("receiptTitle")} description={t("receiptDescription")}>
      {/* The workspace's workbook sales have their own card, so neither tab repeats them. */}
      <ReceiptTabs
        receipt={
          <SessionReceiptShort
            receipt={receipt}
            showProfit
            locale={locale}
            timeZone={timeZone}
            withWorkbooks={false}
            showOpenNote={!readOnly}
          />
        }
        details={
          <SessionReceipt
            totals={receipt.totals}
            attendance={receipt.attendance}
            showProfit
            locale={locale}
            timeZone={timeZone}
            closure={receipt.closure}
            changes={receipt.changes}
            voids={receipt.voids}
            refunds={receipt.refunds}
            unpaid={receipt.unpaid}
            discounts={receipt.discounts}
            showOpenNote={!readOnly}
          />
        }
      />
    </DetailCard>
  );

  return (
    <WorkspaceWorkbookScope workspaceId={centerId}>
    <div className="flex flex-col gap-6">
      <BackLink href={ROUTES.teacherWorkspaceSessions(id)} label={t("back")} />
      {/* The workspace layout owns the page's h1 (PageHeader); a section is an h2 card, as the class page. */}
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-2">
              <h2 className="break-words text-lg font-semibold text-text-primary">{sessionDisplayName(locale, session)}</h2>
              <div className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
                <SessionKindBadge kind={sessionKind(session)} />
                <Badge variant={STATUS_BADGE[displayStatus]}>{tStatus(displayStatus)}</Badge>
                <span>{formatDate(session.date, locale)}</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Clock className="size-4 text-text-muted" aria-hidden />
                  {formatTimeRange(session.startTime, session.endTime, locale)}
                </span>
              </div>
              {displayStatus === "RESCHEDULED" && session.rescheduledToId ? (
                <LinkButton href={ROUTES.teacherWorkspaceSession(id, session.rescheduledToId)} className="w-full sm:w-fit">
                  {tSessions("lifecycle.viewNewSession")}
                </LinkButton>
              ) : null}
            </div>
            {canEnd || canChangeHours ? (
              <div className="flex flex-col gap-2 sm:items-end">
                {canEnd ? (
                  <WorkspaceEndSessionButton workspaceId={id} sessionId={session.id} closeAction={TEACHER_ACTIONS.close} />
                ) : null}
                {/* AA6 (T17, T21) — the same session at new hours; no cut, a workspace's is 0 (D-W24). */}
                {canChangeHours ? (
                  <WorkspaceSessionHoursButton
                    workspaceId={id}
                    todayIso={dateKey(todayInTimezone(timeZone))}
                    session={{
                      sessionId: session.id,
                      date: dateKey(session.date),
                      startTime: session.startTime,
                      endTime: session.endTime,
                      scheduledStartTime: scheduledStart(session),
                      live: displayStatus === "LIVE",
                      cut: null,
                      activePayments: rows.filter((row) => row.payment && !row.payment.refunded).length,
                      canVoid: workspaceCan(ctx, "workspace.payments.manage"),
                      exams: examLines(openExams, session, timeZone, locale),
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {receipt.closure ? (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-border bg-surface-subtle px-4 py-3 text-sm">
          <Lock className="mt-0.5 size-4 shrink-0 text-text-secondary" aria-hidden />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium text-text-primary">
              {receipt.closure.closeMode === "AUTO"
                ? tClosure("closedAuto", { time: formatDateTime(receipt.closure.closedAt, locale, timeZone) })
                : receipt.closure.closedByName
                  ? tClosure("closedManual", {
                      time: formatDateTime(receipt.closure.closedAt, locale, timeZone),
                      name: receipt.closure.closedByName,
                    })
                  : tClosure("closedManualUnknown", { time: formatDateTime(receipt.closure.closedAt, locale, timeZone) })}
            </p>
            <p className="text-text-secondary">{tClosure("locked")}</p>
          </div>
        </div>
      ) : canEnd ? (
        <p className="text-xs text-text-muted">{tSessions("endSession.hint")}</p>
      ) : null}

      <DetailLayout
        main={
          <>
            {before ? <BeforeSessionCard before={before} /> : null}
            <RequiredCard required={required} />
            {/* AA10 (T33, D-AA10-5): a registration link to this session. BUG8 (D-BUG8-8): above the students it brings. */}
            {canShareLink || joinLinks.length > 0 ? (
              <DetailCard title={t("joinLinkTitle")}>
                <WorkspaceJoinLinkCard
                  workspaceId={id}
                  target={{ sessionId: session.id }}
                  links={joinLinks.map((link) => ({ id: link.id, createdAt: link.createdAt.toISOString(), expiresAt: link.expiresAt.toISOString() }))}
                  canShare={canShareLink}
                  timeZone={timeZone}
                />
              </DetailCard>
            ) : null}
            <DetailCard
              title={t("rosterTitle")}
              description={session.classGroupId ? t("rosterDescription") : t("oneTimeNote")}
            >
              <WorkspaceSessionRoster
                workspaceId={id}
                sessionId={session.id}
                rows={rows}
                priceLabel={priceLabel}
                writable={writable}
                readOnly={readOnly}
                actions={TEACHER_ACTIONS}
                canContact
                offers={offers}
                methods={methods}
                timeZone={timeZone}
              />
            </DetailCard>
            {given ? <GiveHomeworkCard given={given} action={giveHomeworkAction} hidden={homeworkPlace} canWrite={mayWriteHomework} /> : null}
            {check ? <CheckHomeworkCard check={check} action={checkHomeworkAction} hidden={homeworkPlace} canWrite={mayWriteHomework} /> : null}
            {/* W9 (D-W42 item 7): homework set from this session, as at a branch (D-W03); none while read-only. */}
            <LinkedAssessments
              ctx={ctx}
              kind="session"
              sessionId={session.id}
              classGroupId={session.classGroupId}
              canCreate={writable && displayStatus !== "CANCELLED" && displayStatus !== "RESCHEDULED"}
            />
            {/* AA12 (T36, D-AA12-1): the note for the students — the owner's, premium now and not archived; read-only once it starts. */}
            <StudentNoteCard
              note={session.studentNote}
              lock={studentNoteLock(session, timeZone, new Date())}
              startsAt={sessionStartsAt(session, timeZone)}
              timeZone={timeZone}
              action={saveTeacherStudentNoteAction}
              hidden={{ centerId, sessionId: session.id }}
              canWrite={writable && workspaceCan(ctx, "workspace.sessions.manage")}
            />
          </>
        }
        side={
          <>
            {closed ? receiptCard : null}
            {/* Z8 (D-Z08 item 3): the workbooks and codes this session offers, and its sales. */}
            {offered.length > 0 || workbookSales.length > 0 || canManageWorkbooks ? (
              <DetailCard title={t("workbooks.title")} description={t("workbooks.description")}>
                <WorkspaceSessionWorkbooks
                  sessionId={session.id}
                  offered={offered}
                  attachable={ownProducts
                    .filter((book) => !offered.some((row) => row.id === book.id))
                    .map((book) => ({ id: book.id, title: book.title }))}
                  sales={workbookSales}
                  canManage={canManageWorkbooks}
                  canSell={canSellWorkbooks}
                  canView
                  changeMethod={{
                    sales: saleMethods,
                    methods,
                    scope: { action: TEACHER_ACTIONS.correctMethod, fields: { workspaceId: centerId } },
                    timeZone,
                  }}
                />
              </DetailCard>
            ) : null}
            <DetailCard title={t("detailsTitle")} contentClassName="gap-0">
              <DetailRow stacked label={tSessions("fields.date")} value={formatDate(session.date, locale)} />
              <DetailRow stacked label={tSessions("fields.time")} value={formatTimeRange(session.startTime, session.endTime, locale)} />
              <DetailRow stacked label={tSessions("fields.status")} value={tStatus(displayStatus)} />
              <DetailRow stacked label={tSessions("fields.price")} value={priceLabel} />
            </DetailCard>
            {closed ? null : receiptCard}
          </>
        }
      />
    </div>
    </WorkspaceWorkbookScope>
  );
}
