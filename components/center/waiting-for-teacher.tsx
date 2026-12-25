import { getLocale, getTranslations } from "next-intl/server";

import { withdrawOfferAction } from "@/app/[locale]/(center)/approvals/request-actions";
import { WithdrawOfferButton } from "@/components/center/withdraw-offer-button";
import { CappedList } from "@/components/shared/capped-list";
import { RequestOfferDiff } from "@/components/shared/request-offer-diff";
import { SectionHeader } from "@/components/shared/section-header";
import { Badge } from "@/components/ui/badge";

import { prisma } from "@/lib/db/client";
import { catalogGradesByIds, catalogSubjectsByIds, catalogSystemsByIds } from "@/lib/db/catalog";
import { scheduleRequestTargets } from "@/lib/db/schedule-requests";
import { requesterProfiles } from "@/lib/db/teacher-requests";
import { catalogLabel } from "@/lib/catalog";
import { displayName } from "@/lib/person-name";
import { offerViews } from "@/lib/request-offer-view";
import { isOfferRequestType } from "@/lib/request-offers";
import { classDisplayName, sessionDisplayName } from "@/lib/session-label";
import { readClassRequest, readRescheduleRequest, readSessionRequest } from "@/lib/teacher-requests";
import type { Prisma } from "@prisma/client";

/** Shown before "Show more". */
const SHOWN = 5;

type Row = {
  id: string;
  type: string;
  requestedBy: string;
  payload: Prisma.JsonValue;
  counterPayload: Prisma.JsonValue;
  confirmBy: Date | null;
};

/**
 * AA14 (U4) — "Waiting for the teacher" on the branch's Approvals: the requests
 * it changed, which the teacher has still to accept or decline — who, what
 * differs, until when — each with **Withdraw offer**. Not part of the pending
 * queues or any count (nothing here waits for the branch). The page has moved
 * the ones past their time to Expired before it read these.
 */
export async function WaitingForTeacher({ centerId, requests }: { centerId: string; requests: Row[] }) {
  if (requests.length === 0) return null;
  const [t, tApprovals, tCommon, locale] = await Promise.all([
    getTranslations("RequestOffers"),
    getTranslations("Approvals"),
    getTranslations("Settings.common"),
    getLocale(),
  ]);

  const sessionIds: string[] = [];
  const classGroupIds: string[] = [];
  const subjectIds = new Set<string>();
  const gradeIds = new Set<string>();
  const systemIds = new Set<string>();
  for (const request of requests) {
    if (request.type === "RESCHEDULE_SESSION") {
      sessionIds.push(readRescheduleRequest(request.payload).sessionId);
      continue;
    }
    const details = request.type === "NEW_CLASS" ? readClassRequest(request.payload) : readSessionRequest(request.payload);
    if ("classGroupId" in details && details.classGroupId) classGroupIds.push(details.classGroupId);
    if (details.subjectId) subjectIds.add(details.subjectId);
    if (details.gradeId) gradeIds.add(details.gradeId);
    if (details.educationSystemId) systemIds.add(details.educationSystemId);
  }
  const [views, profiles, targets, subjects, grades, systems] = await Promise.all([
    offerViews(centerId, requests),
    requesterProfiles(prisma, centerId, requests.map((request) => request.requestedBy)),
    scheduleRequestTargets(prisma, centerId, { sessionIds, classGroupIds }),
    subjectIds.size > 0 ? catalogSubjectsByIds(prisma, [...subjectIds]) : [],
    gradeIds.size > 0 ? catalogGradesByIds(prisma, [...gradeIds]) : [],
    systemIds.size > 0 ? catalogSystemsByIds(prisma, [...systemIds]) : [],
  ]);
  const names = new Map([...subjects, ...grades, ...systems].map((row) => [row.id, catalogLabel(locale, row)]));

  const headline = (request: Row): string => {
    if (request.type === "RESCHEDULE_SESSION") {
      const session = targets.sessions.get(readRescheduleRequest(request.payload).sessionId);
      return session ? sessionDisplayName(locale, session) : tApprovals("scheduleRequests.targetGone");
    }
    const details = request.type === "NEW_CLASS" ? readClassRequest(request.payload) : readSessionRequest(request.payload);
    const classGroup = "classGroupId" in details && details.classGroupId ? targets.classes.get(details.classGroupId) : undefined;
    if (classGroup) return classDisplayName(locale, classGroup);
    return (
      [
        "title" in details ? details.title : null,
        ...[details.subjectId, details.gradeId, details.educationSystemId].map((id) => (id ? names.get(id) : null)),
      ]
        .filter(Boolean)
        .join(" · ") || tCommon("none")
    );
  };

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={t("waitingTitle")} description={t("waitingDescription")} />
      <CappedList
        items={requests}
        limit={SHOWN}
        moreLabel={(hidden) => t("showMore", { count: hidden })}
        render={(request) => {
          const view = views.get(request.id);
          const profile = profiles.get(request.requestedBy);
          if (!view || !isOfferRequestType(request.type)) return null;
          return (
            <article key={request.id} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                    <span className="min-w-0 break-words">{profile ? displayName(profile, locale) : tCommon("none")}</span>
                    <Badge variant="neutral">{t(`type.${request.type}`)}</Badge>
                    <Badge variant="warning">{t("waitingBadge")}</Badge>
                  </p>
                  <p className="mt-1 break-words text-sm text-text-secondary">{headline(request)}</p>
                  <p className="mt-1 text-xs text-text-muted">{t("teacherAnswersBy", { deadline: view.deadline })}</p>
                </div>
                <WithdrawOfferButton id={request.id} action={withdrawOfferAction} />
              </div>
              <RequestOfferDiff rows={view.rows} reader="branch" changedOnly />
            </article>
          );
        }}
      />
    </section>
  );
}
