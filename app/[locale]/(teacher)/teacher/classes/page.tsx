import { getLocale, getTranslations } from "next-intl/server";
import { BookOpen, ChevronRight, ClipboardList } from "lucide-react";

import { ClassRequestDialog, type ClassRequestBranch } from "@/app/[locale]/(teacher)/teacher/classes/class-request-form";
import { withdrawRequestAction } from "@/app/[locale]/(teacher)/teacher/classes/schedule-request-actions";
import { BottomActionBar } from "@/components/shared/bottom-action-bar";
import { PageHeader } from "@/components/shared/page-header";
import { QueueTabs } from "@/components/shared/queue-tabs";
import { ResultsRegion } from "@/components/shared/results-region";
import { OfferAnswer } from "@/components/teacher/offer-answer";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ctxCan } from "@/lib/auth/tenant";
import { branchesInView, getTeacherScope, showsBranches } from "@/lib/auth/teacher-scope";
import { BranchFilter } from "@/components/teacher/branch-filter";
import { branchName } from "@/lib/branch-name";
import { scoped } from "@/lib/db/scoped";
import { prisma } from "@/lib/db/client";
import { teacherClassOverview } from "@/lib/db/assistant-reads";
import { expireOwnOffers } from "@/lib/db/request-offers";
import { scheduleRequestTargets } from "@/lib/db/schedule-requests";
import { listRequestBranches } from "@/lib/db/teacher-requests";
import { formatDate, formatDay, formatDayRange, formatNumber, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { offerViews } from "@/lib/request-offer-view";
import { REQUEST_STATUS_BADGE, requestStatusKey } from "@/lib/request-offers";
import { summarizeScheduleRequest } from "@/lib/schedule-request-view";
import { sessionDisplayName } from "@/lib/session-label";
import { SCHEDULE_REQUEST_TYPES, isScheduleRequestType, readClassRequest, requestsAllowed, scheduleRequestTarget } from "@/lib/teacher-requests";
import {
  branchRequestCatalog,
  branchRequestExtras,
  globalRequestCatalog,
  requestContactFor,
} from "@/lib/teacher-request-options";
import { EmptyState } from "@/components/shared/empty-state";

const CLASS_BADGE = { running: "success", upcoming: "info", ended: "neutral", inactive: "neutral" } as const;
type ClassStatus = keyof typeof CLASS_BADGE;
const CLASS_ORDER: Record<ClassStatus, number> = { running: 0, upcoming: 1, ended: 2, inactive: 3 };

/** The `?tab=` values; "classes" is the bare URL (the default). */
const TABS = ["classes", "requests"] as const;

/**
 * The teacher's Classes (spec §4.2 item 4) — two tabs (Y10, D-Y10):
 *
 * - **My classes** (the default, every teacher — an ACTIVE TEACHER membership
 *   is the authority, like the class page): every class the teacher teaches at
 *   their branches, the All-branches union with a Branch filter (U7 — one
 *   scoped read per branch, never a `where` across branches). Each shows its
 *   name, branch, weekly schedule, period, number of students, next session
 *   and status, and opens the class page.
 * - **My requests** (where a branch in view grants `changeRequest.create`):
 *   the request-a-class form (Y9) and every request the teacher filed at those
 *   branches — class requests and the Y10 schedule requests — each with its
 *   status and, while pending, **Withdraw**. AA14 (U4): one the branch changed
 *   is answered here too ("See the changes").
 *
 * **Request a class** (AA5, T42) is the page's main action on **both** tabs,
 * as "Request a session" is on Sessions. Its Branch select lists the branches
 * that grant the cell and take this teacher's requests (their own picks),
 * plus (Y9) every other branch open to requests (the global catalog).
 */
export default async function TeacherClassesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const scope = await getTeacherScope();
  const rawParams = await searchParams;
  const granting = scope.inView.filter((branch) => ctxCan(branch, "changeRequest.create"));
  const tab = granting.length > 0 && rawParams.tab === "requests" ? "requests" : "classes";
  const withBranch = showsBranches(scope);
  const listed = branchesInView(scope, rawParams.branch);
  const branchFilter = withBranch && listed.length === 1 ? listed[0].center.id : null;

  const t = await getTranslations("TeacherClasses");
  const tDays = await getTranslations("Classes");
  const tCommon = await getTranslations("Settings.common");
  const tRequests = await getTranslations("ScheduleRequests");
  const locale = await getLocale();
  const dayNames = tDays.raw("dayNames") as string[];
  const now = new Date();

  // The tab counts: the classes in the list, and the teacher's own pending requests.
  // AA14 (U4): an offer they never answered has expired by now — moved before anything counts it (rule 12).
  await expireOwnOffers(prisma, scope.user.id, now);
  const [classesPerBranch, pendingCounts] = await Promise.all([
    Promise.all(
      listed.map(async (ctx) => {
        const today = todayInTimezone(centreTimeZone(ctx.settings), now);
        const rows = await teacherClassOverview(prisma, { centerId: ctx.center.id, teacherUserId: ctx.user.id, today });
        return rows.map((row) => ({ row, ctx, today }));
      }),
    ),
    Promise.all(
      granting
        .filter((ctx) => listed.includes(ctx))
        .map((ctx) => scoped(ctx).changeRequests.count({ requestedBy: ctx.user.id, type: { not: "BRING_STUDENTS" }, status: { in: ["PENDING", "AWAITING_TEACHER"] } })),
    ),
  ]);
  const classes = classesPerBranch
    .flat()
    .map((entry) => {
      const { row, today } = entry;
      const status: ClassStatus = !row.active
        ? "inactive"
        : dateKey(row.endDate) < dateKey(today)
          ? "ended"
          : dateKey(row.startDate) > dateKey(today)
            ? "upcoming"
            : "running";
      return { ...entry, status };
    })
    .sort(
      (a, b) =>
        CLASS_ORDER[a.status] - CLASS_ORDER[b.status] ||
        (a.row.nextSession?.date.getTime() ?? Infinity) - (b.row.nextSession?.date.getTime() ?? Infinity) ||
        sessionDisplayName(locale, { classGroup: a.row }).localeCompare(sessionDisplayName(locale, { classGroup: b.row })),
    );
  const pendingTotal = pendingCounts.reduce((sum, count) => sum + count, 0);

  const tabs =
    granting.length > 0
      ? (
          <QueueTabs
            tabs={TABS.map((key) => ({
              key,
              label: t(`tabs.${key}`),
              count: key === "classes" ? classes.length : pendingTotal,
            }))}
            active={tab}
            basePath={ROUTES.teacherClasses}
            label={t("tabs.label")}
            selectLabel={t("tabs.selectLabel")}
            allKey="classes"
            param="tab"
            keep={{ branch: branchFilter }}
          />
        )
      : null;

  const branchFilterControl = withBranch ? (
    <BranchFilter
      branches={scope.inView.map((branch) => ({ id: branch.center.id, name: branchName(branch.center, locale) }))}
      value={branchFilter ?? ""}
    />
  ) : null;

  // Y9 (D-Y09): the form lists every branch this teacher may ask — the branches
  // they teach at that take their requests, and every other branch open to
  // requests (the branch decides at approval). The action re-resolves it.
  const trusted = granting.filter((ctx) => requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings));
  const memberIds = new Set(scope.contexts.map((branch) => branch.center.id));
  const others = (await listRequestBranches(prisma, scope.user.id)).filter(
    (branch) => branch.canRequest && !branch.member && !memberIds.has(branch.id),
  );
  const globalCatalog = others.length > 0 ? await globalRequestCatalog(locale) : null;
  const requestBranches: ClassRequestBranch[] = [
    ...(await Promise.all(
      trusted.map(async (ctx) => {
        const { terms, todayIso } = await branchRequestExtras(ctx.center.id);
        return {
          id: ctx.center.id,
          name: branchName(ctx.center, locale),
          member: true,
          catalog: await branchRequestCatalog(ctx, tCommon("inactive")),
          terms,
          todayIso,
        };
      }),
    )),
    ...(await Promise.all(
      others.map(async (branch) => {
        const { terms, todayIso } = await branchRequestExtras(branch.id);
        return { id: branch.id, name: branchName(branch, locale), member: false, catalog: globalCatalog!, terms, todayIso };
      }),
    )),
  ];
  const contact = others.length > 0 ? await requestContactFor(scope.user.id, locale) : undefined;
  const requestAction =
    requestBranches.length > 0 ? (
      // Z17 (D-Z17): the page's one main action — at the thumb on a phone.
      <BottomActionBar>
        <ClassRequestDialog
          label={t("request.button")}
          title={t("request.title")}
          description={t("request.description")}
          cancelLabel={tCommon("cancel")}
          branches={requestBranches}
          defaultSubjectId={scope.user.defaultSubjectId}
          contact={contact}
        />
      </BottomActionBar>
    ) : undefined;

  if (tab === "classes") {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title={t("title")}
          description={withBranch ? t("classesSubtitleAll") : t("classesSubtitle", { center: branchName(scope.inView[0].center, locale) })}
          action={requestAction}
        />
        {tabs}
        {branchFilterControl}
        <ResultsRegion>
        {classes.length === 0 ? (
          <EmptyState icon={<BookOpen />} title={t("classesEmpty")} description={t("classesEmptyHint")} />
        ) : (
          <ul className="stagger-in flex flex-col gap-3">
            {classes.map(({ row, ctx, status }) => (
              <li key={row.id}>
                <Link
                  href={ROUTES.teacherClass(row.id)}
                  className="group flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 transition-ui hover:bg-surface-hover focus-ring md:flex-row md:items-center md:gap-6"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">{sessionDisplayName(locale, { classGroup: row })}</span>
                      <Badge variant={CLASS_BADGE[status]}>{t(`classStatus.${status}`)}</Badge>
                    </p>
                    {withBranch ? <p className="mt-1 text-xs font-medium text-text-secondary">{branchName(ctx.center, locale)}</p> : null}
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-muted">
                      {row.schedules.length === 0 ? (
                        <span>{t("noWeeklySlots")}</span>
                      ) : (
                        row.schedules.map((slot) => (
                          <span key={slot.id}>
                            {dayNames[slot.dayOfWeek]} <span dir="ltr">{formatTimeRange(slot.startTime, slot.endTime, locale)}</span>
                          </span>
                        ))
                      )}
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3 md:w-[28rem] md:shrink-0 xl:w-[38rem]">
                    <div className="min-w-0">
                      <dt className="text-text-muted">{t("fields.period")}</dt>
                      <dd className="font-medium text-text-primary">{formatDayRange(row.startDate, row.endDate, locale)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-text-muted">{t("fields.students")}</dt>
                      <dd className="font-medium tabular-nums text-text-primary">{formatNumber(row._count.enrollments, locale)}</dd>
                    </div>
                    <div className="col-span-2 min-w-0 sm:col-span-1">
                      <dt className="text-text-muted">{t("fields.nextSession")}</dt>
                      <dd className="font-medium text-text-primary">
                        {row.nextSession ? (
                          <>
                            {formatDay(row.nextSession.date, locale)}{" "}
                            <span dir="ltr">{formatTimeRange(row.nextSession.startTime, row.nextSession.endTime, locale)}</span>
                          </>
                        ) : (
                          t("noNextSession")
                        )}
                      </dd>
                    </div>
                  </dl>
                  <ChevronRight className="hidden size-4 shrink-0 text-text-muted md:block rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
        </ResultsRegion>
      </div>
    );
  }

  // ── My requests ──────────────────────────────────────────────────────────
  const requestBranchesInView = granting.filter((ctx) => listed.includes(ctx));
  const perBranch = await Promise.all(
    granting.map(async (branch) => {
      const db = scoped(branch);
      const [systems, subjects, grades, requests] = await Promise.all([
        db.educationSystems.list(),
        db.subjects.list(),
        db.grades.list(),
        requestBranchesInView.includes(branch)
          ? db.changeRequests.list(
              { requestedBy: branch.user.id, type: { in: ["NEW_CLASS", ...SCHEDULE_REQUEST_TYPES] } },
              { take: 100 },
            )
          : [],
      ]);
      // Y10: the sessions and classes the schedule requests name — this branch's own rows.
      const ids = { sessionIds: [] as string[], classGroupIds: [] as string[] };
      for (const request of requests) {
        if (!isScheduleRequestType(request.type)) continue;
        const target = scheduleRequestTarget(request.type, request.payload);
        if (target.sessionId) ids.sessionIds.push(target.sessionId);
        if (target.classGroupId) ids.classGroupIds.push(target.classGroupId);
      }
      const [targets, offers] = await Promise.all([
        scheduleRequestTargets(prisma, branch.center.id, ids),
        offerViews(branch.center.id, requests.filter((request) => request.status === "AWAITING_TEACHER")),
      ]);
      // A past request keeps naming the entry it asked for even if the platform
      // has since deactivated it (R8), so this reads the full lists — each
      // branch's own names. (The form above offers only what is still on offer.)
      return {
        branch,
        subjectNameById: new Map(subjects.map((subject) => [subject.id, subject.name])),
        gradeNameById: new Map(grades.map((grade) => [grade.id, grade.name])),
        systemNameById: new Map(systems.map((system) => [system.id, system.name])),
        requests,
        targets,
        offers,
      };
    }),
  );

  const requests = perBranch
    .flatMap((entry) => entry.requests.map((request) => ({ request, entry })))
    .sort((a, b) => b.request.createdAt.getTime() - a.request.createdAt.getTime());

  return (
    <div className="flex flex-col gap-6">
      {/* Z3 (D-Z03 item 6): the request form opens in a dialog from the header. */}
      <PageHeader
        title={t("title")}
        description={withBranch ? t("subtitleAll") : t("subtitle", { center: branchName(scope.inView[0].center, locale) })}
        action={requestAction}
      />
      {tabs}

      <Card>
        <CardHeader>
          <CardTitle>{t("listTitle")}</CardTitle>
          <CardDescription>{t("listDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {branchFilterControl}
          <ResultsRegion>
          {requests.length === 0 ? (
            <EmptyState icon={<ClipboardList />} title={t("empty")} description={t("emptyHint")} />
          ) : (
            <ul className="flex flex-col gap-2">
              {requests.map(({ request, entry }) => {
                const schedule = isScheduleRequestType(request.type)
                  ? summarizeScheduleRequest(locale, { type: request.type, payload: request.payload }, entry.targets)
                  : null;
                const payload = schedule ? null : readClassRequest(request.payload);
                const subject = payload?.subjectId ? entry.subjectNameById.get(payload.subjectId) : undefined;
                const grade = [
                  payload?.gradeId ? entry.gradeNameById.get(payload.gradeId) : undefined,
                  payload?.educationSystemId ? entry.systemNameById.get(payload.educationSystemId) : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const headline = schedule
                  ? schedule.target ?? tRequests("targetGone")
                  : [subject, grade].filter(Boolean).join(" · ") || tCommon("none");
                const status = requestStatusKey(request, now);
                const offer = entry.offers.get(request.id);
                return (
                  <li
                    key={request.id}
                    className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                        <span>{headline}</span>
                        <Badge variant="neutral">{tRequests(`type.${request.type}`)}</Badge>
                        {request.viaAssistant ? <Badge variant="neutral">{tRequests("viaAssistant")}</Badge> : null}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                        {withBranch ? <span className="font-medium text-text-secondary">{branchName(entry.branch.center, locale)}</span> : null}
                        {schedule?.current ? <span>{schedule.current}</span> : null}
                        {schedule?.proposed ? <span>{tRequests("proposedLine", { slot: schedule.proposed })}</span> : null}
                        {schedule?.lastDate ? <span>{tRequests("lastDateLine", { date: schedule.lastDate })}</span> : null}
                        {payload?.slots.map((slot) => (
                          <span key={`${slot.dayOfWeek}-${slot.startTime}`}>
                            {dayNames[slot.dayOfWeek]} <span dir="ltr">{formatTimeRange(slot.startTime, slot.endTime, locale)}</span>
                          </span>
                        ))}
                        <span>{formatDate(request.createdAt, locale)}</span>
                      </p>
                      {schedule?.reason ? <p className="mt-1 text-xs text-text-secondary">{schedule.reason}</p> : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                      <Badge variant={REQUEST_STATUS_BADGE[status]}>{t(`status.${status}`)}</Badge>
                      {offer ? <OfferAnswer centerId={entry.branch.center.id} view={offer} headline={headline} /> : null}
                      {status === "PENDING" || status === "AWAITING_TEACHER" ? (
                        <WithdrawRequestButton id={request.id} centerId={entry.branch.center.id} action={withdrawRequestAction} />
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          </ResultsRegion>
        </CardContent>
      </Card>
    </div>
  );
}
