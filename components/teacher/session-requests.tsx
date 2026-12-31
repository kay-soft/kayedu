import { ClipboardList } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { withdrawRequestAction } from "@/app/[locale]/(teacher)/teacher/classes/schedule-request-actions";
import { EmptyState } from "@/components/shared/empty-state";
import { OfferAnswer } from "@/components/teacher/offer-answer";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { Badge } from "@/components/ui/badge";
import { branchName } from "@/lib/branch-name";
import type { OwnRequest } from "@/lib/db/own-requests";
import { formatDate } from "@/lib/format";
import { ownRequestLines } from "@/lib/own-request-lines";
import { offerViews } from "@/lib/request-offer-view";
import { REQUEST_STATUS_BADGE, requestStatusKey } from "@/lib/request-offers";
import { cn } from "@/lib/utils";

/**
 * The **Requested** tab of the teacher's Sessions page (BUG5, note 30,
 * D-BUG5-11): the sessions they asked for — a new one, a move, a cancellation —
 * each with its state, the branch's changes to answer (AA14's "See the
 * changes") and Withdraw while it waits. As Classes → My requests does.
 */
export async function SessionRequests({ requests, now }: { requests: OwnRequest[]; now: Date }) {
  const [t, tStatus, tRequests, tOwn, tDays, locale] = await Promise.all([
    getTranslations("TeacherSessions.tabs"),
    getTranslations("TeacherClasses.status"),
    getTranslations("ScheduleRequests"),
    getTranslations("TeacherApprovals.own"),
    getTranslations("Classes"),
    getLocale(),
  ]);
  if (requests.length === 0) {
    return <EmptyState icon={<ClipboardList />} title={t("empty.requested")} description={t("emptyHint.requested")} />;
  }

  const awaiting = requests.filter((request) => request.status === "AWAITING_TEACHER");
  const offers = new Map(
    (
      await Promise.all(
        [...new Set(awaiting.map((request) => request.branch.id))].map((branchId) =>
          offerViews(branchId, awaiting.filter((request) => request.branch.id === branchId)),
        ),
      )
    ).flatMap((entries) => [...entries]),
  );
  const text = {
    dayNames: tDays.raw("dayNames") as string[],
    targetGone: tRequests("targetGone"),
    proposed: (slot: string) => tRequests("proposedLine", { slot }),
    lastDate: (date: string) => tRequests("lastDateLine", { date }),
    bringStudents: tRequests("bringStudents"),
  };

  return (
    <ul className="flex flex-col gap-3">
      {requests.map((request) => {
        const { headline, facts, reason } = ownRequestLines(locale, request, text);
        const status = requestStatusKey(request, now);
        const offer = offers.get(request.id);
        const waiting = status === "PENDING" || status === "AWAITING_TEACHER";
        return (
          <li
            key={request.id}
            className={cn(
              "flex flex-col gap-3 rounded-xl border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between",
              offer ? "border-warning" : "border-border",
            )}
          >
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                <span className="min-w-0 break-words">{headline}</span>
                <Badge variant="neutral">{tRequests(`type.${request.type}`)}</Badge>
                {request.viaAssistant ? <Badge variant="neutral">{tRequests("viaAssistant")}</Badge> : null}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                <span className="font-medium text-text-secondary">{branchName(request.branch, locale)}</span>
                {facts.map((fact) => (
                  <span key={fact}>{fact}</span>
                ))}
                <span>{tOwn("sentOn", { date: formatDate(request.createdAt, locale) })}</span>
              </p>
              {offer ? <p className="mt-1 text-sm text-text-primary">{tOwn("changedLine", { deadline: offer.deadline })}</p> : null}
              {reason ? <p className="mt-1 text-xs break-words text-text-secondary">{reason}</p> : null}
            </div>
            <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
              <Badge variant={REQUEST_STATUS_BADGE[status]}>{tStatus(status)}</Badge>
              {offer ? <OfferAnswer centerId={request.branch.id} view={offer} headline={headline} /> : null}
              {waiting ? <WithdrawRequestButton id={request.id} centerId={request.branch.id} action={withdrawRequestAction} /> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
