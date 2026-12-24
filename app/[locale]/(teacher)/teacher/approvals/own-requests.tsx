import { getLocale, getTranslations } from "next-intl/server";

import { withdrawRequestAction } from "@/app/[locale]/(teacher)/teacher/classes/schedule-request-actions";
import { CappedList } from "@/components/shared/capped-list";
import { SectionHeader } from "@/components/shared/section-header";
import { OfferAnswer } from "@/components/teacher/offer-answer";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { Badge } from "@/components/ui/badge";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { ownPendingRequests, type OwnPendingRequest } from "@/lib/db/own-requests";
import { formatDate, formatDay, formatTimeRange } from "@/lib/format";
import { offerViews } from "@/lib/request-offer-view";
import { summarizeScheduleRequest } from "@/lib/schedule-request-view";
import { sessionDisplayName } from "@/lib/session-label";
import { isScheduleRequestType, readClassRequest, readSessionRequest } from "@/lib/teacher-requests";
import { cn } from "@/lib/utils";

/** Rows shown before "Show more": the page's own work — students waiting — stays near. */
const SHOWN = 3;

/**
 * **My pending requests** (AA2, T54) — what the teacher asked their branches
 * for and is still waiting on: class, session, reschedule, cancel and end
 * class, newest first, at **every** branch whatever the page's Branch filter
 * says, each naming its branch, tagged "Via assistant" when an assistant filed
 * it, with **Withdraw** (the Y10 action and its confirmation). Decided requests
 * stay on Classes → My requests. AA14 (U4): a request the branch changed is on
 * top, "Waiting for you", with the two versions to compare and answer
 * (`OfferAnswer`); every one of them is shown, never behind "Show more".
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
  const awaiting = requests.filter((request) => request.status === "AWAITING_TEACHER");
  const views = new Map(
    (
      await Promise.all(
        [...new Set(awaiting.map((request) => request.branch.id))].map((branchId) =>
          offerViews(branchId, awaiting.filter((request) => request.branch.id === branchId)),
        ),
      )
    ).flatMap((entries) => [...entries]),
  );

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
          limit={Math.max(SHOWN, awaiting.length)}
          moreLabel={(hidden) => t("showMore", { count: hidden })}
          render={(request) => {
            const { headline, facts, reason } = lines(request);
            const view = views.get(request.id);
            return (
              <article
                key={request.id}
                className={cn(
                  "flex flex-col gap-3 rounded-xl border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between",
                  view ? "border-warning" : "border-border",
                )}
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                    <span className="min-w-0 break-words">{headline}</span>
                    <Badge variant="neutral">{tRequests(`type.${request.type}`)}</Badge>
                    <Badge variant="warning">{view ? t("waitingForYou") : tRequests("waiting")}</Badge>
                    {request.viaAssistant ? <Badge variant="neutral">{tRequests("viaAssistant")}</Badge> : null}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                    <span className="font-medium text-text-secondary">{branchName(request.branch, locale)}</span>
                    {facts.map((fact) => (fact ? <span key={fact}>{fact}</span> : null))}
                    <span>{t("sentOn", { date: formatDate(request.createdAt, locale) })}</span>
                  </p>
                  {view ? <p className="mt-1 text-sm text-text-primary">{t("changedLine", { deadline: view.deadline })}</p> : null}
                  {reason ? <p className="mt-1 break-words text-xs text-text-secondary">{reason}</p> : null}
                </div>
                <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                  {view ? <OfferAnswer centerId={request.branch.id} view={view} headline={headline} /> : null}
                  <WithdrawRequestButton id={request.id} centerId={request.branch.id} action={withdrawRequestAction} />
                </div>
              </article>
            );
          }}
        />
      ) : null}
    </section>
  );
}
