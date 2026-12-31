import { assistantCheckHomeworkAction, assistantGiveHomeworkAction, saveAssistantStudentNoteAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/student-note-actions";
import { CheckHomeworkCard, GiveHomeworkCard } from "@/components/shared/notebook-cards";
import { StudentNoteCard } from "@/components/shared/student-note-card";
import { givenHomework, homeworkToCheck } from "@/lib/db/notebook-homework";
import { studentNoteLock } from "@/lib/db/session-notes";
import { sessionStartsAt } from "@/lib/expected-at";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { assistantWorkspaceCorrectMethodAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/workspaces/workbook-actions";
import {
  assistantWorkspaceCheckInAction,
  assistantWorkspaceCloseSessionAction,
  assistantWorkspaceRecordPaymentAction,
  assistantWorkspaceRefundPaymentAction,
  assistantWorkspaceSetAttendanceAction,
  assistantWorkspaceVoidPaymentAction,
} from "@/app/[locale]/(assistant)/assistant/[teacherId]/workspaces/actions";
import { AssistantWorkbookScope } from "@/app/[locale]/(assistant)/assistant/[teacherId]/workspaces/assistant-workbook-scope";
import { WorkspaceSessionWorkbooks } from "@/components/teacher/workspaces/workspace-session-workbooks";
import {
  WorkspaceEndSessionButton,
  WorkspaceSessionRoster,
  type WorkspaceSessionActions,
} from "@/components/teacher/workspaces/workspace-session-roster";
import { DetailCard, DetailLayout } from "@/components/shared/detail-layout";
import { DetailRow } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { RowActions } from "@/components/shared/action-bar";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { RequiredCard } from "@/components/teacher/required-card";
import { Badge } from "@/components/ui/badge";
import { getAssistantScope, scopeCan, scopeWorkspace } from "@/lib/auth/assistant-context";
import { prisma } from "@/lib/db/client";
import { requiredAtSession } from "@/lib/db/required-entry";
import { closeSessionIfDayOver, sessionTimeZone } from "@/lib/db/session-lifecycle";
import { offeredWorkbooks, sessionWorkbookSales, workbookOffers } from "@/lib/db/session-workbooks";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import { workspaceMethodChange, workspaceSessionDetail, workspaceSessionRoster } from "@/lib/db/workspace-attendance";
import { formatDate, formatMoney, formatTimeRange } from "@/lib/format";
import { ROUTES, assessmentRoutes } from "@/lib/routes";
import { dateKey, sessionOpenDay, todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName, sessionKind } from "@/lib/session-label";

const STATUS_BADGE = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

/** The assistant's actions — each re-resolves the link and the workspace on the server. */
const ASSISTANT_ACTIONS: WorkspaceSessionActions = {
  checkIn: assistantWorkspaceCheckInAction,
  setAttendance: assistantWorkspaceSetAttendanceAction,
  record: assistantWorkspaceRecordPaymentAction,
  voidPayment: assistantWorkspaceVoidPaymentAction,
  refundPayment: assistantWorkspaceRefundPaymentAction,
  correctMethod: assistantWorkspaceCorrectMethodAction,
  close: assistantWorkspaceCloseSessionAction,
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("WorkspaceSession");
  return { title: t("metaTitle") };
}

/**
 * One workspace session, for the teacher's assistant (W8d, D-W41 items 9, 10):
 * the W8c roster with **Check in**, corrections and **End session** under
 * `checkin.workspace`, and **Record payment**, **Void** and **Refund** under
 * `payments.workspace` — the same component as the teacher's, posting to the
 * assistant's actions. Read-only otherwise (`classes.view` alone), and when
 * the workspace is archived. Phones only under `students.phones`. A session
 * before the assistant's floor (the teacher's `teacherHistoryDays`) or of
 * another workspace is a 404. **No receipt, split or settlement** here: the
 * money summary is the teacher's (Earnings, Full only). The lazy end-of-day
 * close runs on read, as on the teacher's page — the system's close, not the
 * assistant's.
 *
 * Z8 (D-Z08 item 4): under `payments.workspace` the assistant also sells the
 * teacher's workbooks and codes here — the roster's Record payment with its
 * "Bought …" rows, and **Sell workbook** on today's open session — and voids
 * a sale made at this session. Managing products (attach, stock, codes) is
 * the teacher's only, and the assistant has no product or receipt page.
 */
export default async function AssistantWorkspaceSessionPage({
  params,
}: {
  params: Promise<{ teacherId: string; id: string; sessionId: string }>;
}) {
  const { teacherId, id, sessionId } = await params;
  const scope = await getAssistantScope(teacherId);
  if (!scope) notFound();
  const workspace = scopeWorkspace(scope, id);
  if (!workspace) notFound();
  const centerId = workspace.centerId;
  await closeSessionIfDayOver(prisma, centerId, sessionId);
  const session = await workspaceSessionDetail(prisma, centerId, sessionId);
  if (!session || (workspace.floor && session.date < workspace.floor)) notFound();

  const [t, tAssistant, tStatus, tSessions, locale] = await Promise.all([
    getTranslations("WorkspaceSession"),
    getTranslations("Assistants.work.workspaces"),
    getTranslations("Sessions.status"),
    getTranslations("Sessions"),
    getLocale(),
  ]);
  const timeZone = sessionTimeZone(session, workspace.zone);
  const displayStatus = deriveSessionDisplayStatus(session, new Date(), timeZone);
  const readOnly = session.closedAt !== null || displayStatus === "CANCELLED" || displayStatus === "RESCHEDULED";
  // The teacher is premium (the link is effective); archived = read-only. The server decides anyway.
  const writable = workspace.archivedAt === null;
  const canCheckIn = scopeCan(scope, "checkin.workspace", centerId);
  const canPay = scopeCan(scope, "payments.workspace", centerId);
  const withPhones = scopeCan(scope, "students.phones", centerId);
  // AA5: a session added after its date is "today's" on the day it was added.
  const sessionToday = dateKey(sessionOpenDay(session, timeZone)) === dateKey(todayInTimezone(timeZone));
  const mayChangeMethod = writable && canPay;
  const canSellWorkbooks = mayChangeMethod && !readOnly && sessionToday;
  const [rows, offered, workbookSales] = await Promise.all([
    workspaceSessionRoster(prisma, centerId, session, readOnly, { withPhones }),
    offeredWorkbooks(prisma, centerId, session),
    sessionWorkbookSales(prisma, centerId, session.id),
  ]);
  const { methods, sales: saleMethods } = await workspaceMethodChange(prisma, centerId, workbookSales, mayChangeMethod);
  const offers = canSellWorkbooks ? workbookOffers(offered) : [];
  const canEnd = writable && canCheckIn && !readOnly && displayStatus === "LIVE";
  const priceLabel = formatMoney(session.priceSnapshot, locale);
  const extraFields = { teacherId };
  // W9 (D-W42 item 9): homework from this session, with `assessments.manage` here, as the teacher's own (D-W03).
  const canAddHomework =
    writable && scopeCan(scope, "assessments.manage", centerId) && session.classGroupId !== null && displayStatus !== "CANCELLED" && displayStatus !== "RESCHEDULED";
  // Z9 (D-Z09 item 4): an exam linked to this session, under the same grant — while its class is active (D-W02).
  const canAddExam = canAddHomework && session.classGroup?.active === true;
  const newBase = assessmentRoutes({ kind: "assistant", teacherId }).newBase;
  const tAssessments = await getTranslations("TeacherAssessments");

  // ADD1 (D-ADD1-4): the teacher's notebook homework, for a co-teacher assistant only.
  const now = new Date();
  // ADD5 (D-ADD5-9): and what this session requires, by the same grant.
  const [given, check, required] = scopeCan(scope, "assessments.manage", centerId)
    ? await Promise.all([
        givenHomework(prisma, centerId, session.id, now),
        homeworkToCheck(prisma, centerId, session.id, { floor: workspace.floor, now }),
        requiredAtSession(prisma, centerId, session.id, now),
      ])
    : [null, null, null];
  const homeworkPlace = { teacherId, centerId, sessionId: session.id };

  return (
    <AssistantWorkbookScope teacherId={teacherId} workspaceId={centerId}>
    <div className="flex flex-col gap-6">
      <PageHeader
        title={sessionDisplayName(locale, session)}
        description={workspace.centerName}
        back={{ href: ROUTES.assistantWorkspaceSessions(teacherId, centerId), label: tAssistant("sessionsTitle") }}
        meta={
          <div className="flex flex-wrap items-center gap-2">
            <SessionKindBadge kind={sessionKind(session)} />
            <Badge variant={STATUS_BADGE[displayStatus]}>{tStatus(displayStatus)}</Badge>
            <Badge variant="neutral">{tAssistant("private")}</Badge>
          </div>
        }
        action={
          canEnd ? (
            <WorkspaceEndSessionButton workspaceId={centerId} sessionId={session.id} closeAction={ASSISTANT_ACTIONS.close} extraFields={extraFields} />
          ) : undefined
        }
      />
      {writable ? null : <FormMessage tone="info">{tAssistant("archivedNote")}</FormMessage>}
      {!canCheckIn && !canPay ? <FormMessage tone="info">{tAssistant("readOnlyNote")}</FormMessage> : null}
      {canAddHomework ? (
        <RowActions>
          <LinkButton href={`${newBase}?type=HOMEWORK&session=${encodeURIComponent(session.id)}`} className="w-full sm:w-fit">
            {tAssessments("addHomework")}
          </LinkButton>
          {canAddExam ? (
            <LinkButton
              href={`${newBase}?type=EXAM&class=${encodeURIComponent(session.classGroupId!)}&session=${encodeURIComponent(session.id)}`}
              className="w-full sm:w-fit"
            >
              {tAssessments("addSessionExam")}
            </LinkButton>
          ) : null}
        </RowActions>
      ) : null}
      <DetailLayout
        main={
          <>
          <RequiredCard required={required} />
          <DetailCard title={t("rosterTitle")} description={session.classGroupId ? t("rosterDescription") : t("oneTimeNote")}>
            <WorkspaceSessionRoster
              workspaceId={centerId}
              sessionId={session.id}
              rows={rows}
              priceLabel={priceLabel}
              writable={writable}
              readOnly={readOnly}
              actions={ASSISTANT_ACTIONS}
              extraFields={extraFields}
              canCheckIn={canCheckIn}
              canPay={canPay}
              offers={offers}
              methods={methods}
              timeZone={timeZone}
            />
          </DetailCard>
          {given ? <GiveHomeworkCard given={given} action={assistantGiveHomeworkAction} hidden={homeworkPlace} canWrite={writable} /> : null}
          {check ? <CheckHomeworkCard check={check} action={assistantCheckHomeworkAction} hidden={homeworkPlace} canWrite={writable} /> : null}
          </>
        }
        side={
          <>
          {offered.length > 0 || workbookSales.length > 0 ? (
            <DetailCard title={t("workbooks.title")} description={t("workbooks.description")}>
              <WorkspaceSessionWorkbooks
                sessionId={session.id}
                offered={offered}
                attachable={[]}
                sales={workbookSales}
                canManage={false}
                canSell={canSellWorkbooks}
                canView={false}
                changeMethod={{
                  sales: saleMethods,
                  methods,
                  scope: { action: ASSISTANT_ACTIONS.correctMethod, fields: { workspaceId: centerId, ...extraFields } },
                  timeZone,
                }}
              />
            </DetailCard>
          ) : null}
          {/* AA12 (T36, OD-19 → D-AA12-2): the note for students, on the teacher's behalf, under assessments.manage. */}
          <StudentNoteCard
            note={session.studentNote}
            lock={studentNoteLock(session, timeZone, new Date())}
            startsAt={sessionStartsAt(session, timeZone)}
            timeZone={timeZone}
            action={saveAssistantStudentNoteAction}
            hidden={{ teacherId, centerId, sessionId: session.id }}
            canWrite={writable && scopeCan(scope, "assessments.manage", centerId)}
          />
          <DetailCard title={t("detailsTitle")} contentClassName="gap-0">
            <DetailRow stacked label={tSessions("fields.date")} value={formatDate(session.date, locale)} />
            <DetailRow stacked label={tSessions("fields.time")} value={formatTimeRange(session.startTime, session.endTime, locale)} />
            <DetailRow stacked label={tSessions("fields.status")} value={tStatus(displayStatus)} />
            <DetailRow stacked label={tSessions("fields.price")} value={priceLabel} />
          </DetailCard>
          </>
        }
      />
    </div>
    </AssistantWorkbookScope>
  );
}
