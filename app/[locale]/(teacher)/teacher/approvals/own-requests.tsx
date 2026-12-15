import { getLocale, getTranslations } from "next-intl/server";

import { withdrawRequestAction } from "@/app/[locale]/(teacher)/teacher/classes/schedule-request-actions";
import { CappedList } from "@/components/shared/capped-list";
import { SectionHeader } from "@/components/shared/section-header";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { Badge } from "@/components/ui/badge";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { ownPendingRequests, type OwnPendingRequest } from "@/lib/db/own-requests";
import { formatDate, formatDay, formatTimeRange } from "@/lib/format";
import { summarizeScheduleRequest } from "@/lib/schedule-request-view";
import { sessionDisplayName } from "@/lib/session-label";
import { isScheduleRequestType, readClassRequest, readSessionRequest } from "@/lib/teacher-requests";

/** Rows shown before "Show more": the page's own work — students waiting — stays near. */
const SHOWN = 3;

/**
 * **My pending requests** (AA2, T54) — what the teacher asked their branches
 * for and is still waiting on: class, session, reschedule, cancel and end
 * class, newest first, at **every** branch whatever the page's Branch filter
 * says, each naming its branch, tagged "Via assistant" when an assistant filed
 * it, with **Withdraw** (the Y10 action and its confirmation). Decided requests
 * stay on Classes → My requests.
 */
export async function OwnPendingRequests({ teacherUserId }: { teacherUserId: string }) {
  const [t, tRequests, tDays, locale, requests] = await Promise.all([
    getTranslations("TeacherApprovals.own"),
    getTranslations("ScheduleRequests"),
    getTranslations("Classes"),
    getLocale(),
    ownPendingRequests(prisma, teacherUserId),
  ]);
  const dayNames = tDays.raw("dayNames") as string[];

  const lines = (request: OwnPendingRequest) => {
    if (isScheduleRequestType(request.type)) {
      const summary = summarizeScheduleRequest(locale, { type: request.type, payload: request.payload }, request.targets);
      return {
        headline: summary.target ?? tRequests("targetGone"),
        facts: [
          summary.current,
          summary.proposed ? tRequests("proposedLine", { slot: summary.proposed }) : null,
          summary.lastDate ? tRequests("lastDateLine", { date: summary.lastDate }) : null,
        ],
        reason: summary.reason,
      };
    }
    const headline = sessionDisplayName(locale, request.proposal ?? {});
    if (request.type === "NEW_CLASS") {
      const { slots, note } = readClassRequest(request.payload);
      return {
        headline,
        facts: slots.map((slot) => `${dayNames[slot.dayOfWeek]} ${formatTimeRange(slot.startTime, slot.endTime, locale)}`),
        reason: note,
      };
    }
    const { date, startTime, endTime, note } = readSessionRequest(request.payload);
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);
    return {
      headline,
      facts: [valid ? `${formatDay(new Date(`${date}T00:00:00.000Z`), locale)} · ${formatTimeRange(startTime, endTime, locale)}` : null],
      reason: note,
    };
  };

  return (
    <section className="flex flex-col gap-3" aria-label={t("title")}>
      <SectionHeader title={t("title")} description={requests.length > 0 ? t("description") : t("empty")} />
      {requests.length > 0 ? (
        <CappedList
          items={requests}
          limit={SHOWN}
          moreLabel={(hidden) => t("showMore", { count: hidden })}
          render={(request) => {
            const { headline, facts, reason } = lines(request);
            return (
              <article
                key={request.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                    <span className="min-w-0 break-words">{headline}</span>
                    <Badge variant="neutral">{tRequests(`type.${request.type}`)}</Badge>
                    {request.viaAssistant ? <Badge variant="neutral">{tRequests("viaAssistant")}</Badge> : null}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                    <span className="font-medium text-text-secondary">{branchName(request.branch, locale)}</span>
                    {facts.map((fact) => (fact ? <span key={fact}>{fact}</span> : null))}
                    <span>{t("sentOn", { date: formatDate(request.createdAt, locale) })}</span>
                  </p>
                  {reason ? <p className="mt-1 break-words text-xs text-text-secondary">{reason}</p> : null}
                </div>
                <WithdrawRequestButton id={request.id} centerId={request.branch.id} action={withdrawRequestAction} />
              </article>
            );
          }}
        />
      ) : null}
    </section>
  );
}
