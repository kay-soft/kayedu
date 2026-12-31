import type { ReactNode } from "react";
import { ClipboardCheck } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { ApprovalFilters } from "@/app/[locale]/(center)/approvals/approval-filters";
import { ReservationActions } from "@/app/[locale]/(center)/approvals/reservation-actions";
import {
  TeacherRequestActions,
  type ApproveDialogData,
} from "@/app/[locale]/(center)/approvals/teacher-request-actions";
import { approveBookingAction, declineBookingAction } from "@/app/[locale]/(center)/approvals/actions";
import { BringRequestCardActions, ScheduleRequestCardActions } from "@/app/[locale]/(center)/approvals/schedule-request-card-actions";
import { readBringRequest } from "@/lib/db/private-right";
import { expireOffersAt } from "@/lib/db/request-offers";
import { scheduleRequestTargets } from "@/lib/db/schedule-requests";
import type { OfferRequestType } from "@/lib/request-offers";
import { summarizeScheduleRequest } from "@/lib/schedule-request-view";
import type { ClassRequestPrefill } from "@/app/[locale]/(center)/classes/class-form";
import type { NewSessionClassOption, SessionRequestPrefill } from "@/app/[locale]/(center)/sessions/new-session-dialog";
import { BookingActions } from "@/components/center/booking-actions";
import { WaitingForTeacher } from "@/components/center/waiting-for-teacher";
import { ContactButton } from "@/components/student-contact/contact-button";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { QueueTabs } from "@/components/shared/queue-tabs";
import { RequestCard, type RequestDetail } from "@/components/shared/request-card";
import { ResultsRegion } from "@/components/shared/results-region";
import { SectionHeader } from "@/components/shared/section-header";
import { getPendingApprovalCounts } from "@/lib/auth/approval-counts";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { catalogLabel, systemDefaultsById } from "@/lib/catalog";
import { buildCatalogPicker } from "@/lib/catalog-picker";
import { APPROVALS_PAGE_SIZE } from "@/lib/db/approvals";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { recordsWithPhone } from "@/lib/db/student-contact";
import { requesterProfiles, type RequesterProfile } from "@/lib/db/teacher-requests";
import { formatDate, formatDayRange, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { piastresToInputValue } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { termOption } from "@/lib/term-options";
import { classDisplayName, sessionDisplayName } from "@/lib/session-label";
import {
  SCHEDULE_REQUEST_TYPES,
  isScheduleRequestType,
  readClassRequest,
  readRescheduleRequest,
  readSessionRequest,
  openToTeacherRequests,
  requestsAllowed,
  scheduleRequestTarget,
} from "@/lib/teacher-requests";
import { catalogGradesByIds, catalogSubjectsByIds, catalogSystemsByIds } from "@/lib/db/catalog";
import { displayName, type PersonNameFields } from "@/lib/person-name";

/** The `?type=` tabs (F7), in the order they are drawn. */
const APPROVALS_TABS = [
  "all",
  "classRequests",
  "sessionRequests",
  "scheduleChanges",
  "privateStudents",
  "enrolments",
  "bookings",
] as const;
type ApprovalsTab = (typeof APPROVALS_TABS)[number];

/** AA14 (U4) — the request type a tab's "Waiting for the teacher" lists. */
const OFFER_TYPE_OF_TAB: Partial<Record<ApprovalsTab, OfferRequestType>> = {
  classRequests: "NEW_CLASS",
  sessionRequests: "NEW_SESSION",
  scheduleChanges: "RESCHEDULE_SESSION",
};

/**
 * The Approvals queue (spec §4.1 item 9): every PENDING `ChangeRequest`
 * (types NEW_CLASS and NEW_SESSION), `Reservation` and single-session booking
 * at the active branch. Z13 (D-Z13): account claims are gone — a sign-up is
 * linked to a branch's record by phone, then email, with no staff step. OWNER/MANAGER only — `approvals.manage`
 * is not in RECEPTIONIST's baseline or grantable set (`lib/auth/permissions.ts`).
 *
 * Y9 (D-Y09) — **approve with edits.** A teacher's class or session request
 * shows who asked (name, email, the phone they gave, member here or not,
 * trusted, rating average — never a count — and the classes they teach at
 * THIS branch; never another centre's, M12) and everything they proposed.
 * **Approve** opens the New class / New session dialog prefilled from it; the
 * save creates the class or session, approves the request and — for a
 * non-member — adds them as this branch's teacher, in one transaction.
 * **Decline** may also block a non-member's future requests. F7's tabs stay;
 * the teacher queues gain a **Teacher** filter and a **newest / oldest** sort
 * (`?teacher=`, `?sort=newest`; oldest first by default).
 *
 * AA14 (U4): saving the dialog with something the teacher did not ask for
 * creates nothing — their request waits for them, under **Waiting for the
 * teacher** below the queues, until they answer, the time runs out or the
 * branch withdraws the offer.
 */
export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; teacher?: string; sort?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "approvals.manage");
  const db = scoped(ctx);

  const { type: rawType, teacher: rawTeacher, sort: rawSort } = await searchParams;
  const tab: ApprovalsTab = APPROVALS_TABS.find((key) => key === rawType) ?? "all";
  // Only the queues the selected tab shows are read; "All" reads every one.
  const shows = (...kinds: ApprovalsTab[]) => tab === "all" || kinds.includes(tab);
  const newest = rawSort === "newest";
  const showsOffers = tab === "all" || OFFER_TYPE_OF_TAB[tab] !== undefined;

  const t = await getTranslations("Approvals");
  const tDays = await getTranslations("Classes");
  const tCommon = await getTranslations("Settings.common");
  const locale = await getLocale();
  const dayNames = tDays.raw("dayNames") as string[];

  // AA14 (U4): offers past their time are moved to Expired before anything reads them (rule 12).
  await expireOffersAt(prisma, ctx.center.id);

  // F7 — every number on this screen (the tabs, the header, the "showing N of
  // M" notes) is one `pendingApprovalCounts` read, the same one the sidebar
  // badge shows, so none of them can disagree with the rows below.
  const counts = await getPendingApprovalCounts(ctx);

  // Y9: the Teacher filter's options — whoever has a request waiting here.
  const requesterIds = shows("classRequests", "sessionRequests", "scheduleChanges", "privateStudents")
    ? await db.changeRequests.pendingRequesterIds()
    : [];
  const teacherFilter = rawTeacher && requesterIds.includes(rawTeacher) ? rawTeacher : null;
  const byTeacher = teacherFilter ? { requestedBy: teacherFilter } : {};

  // Oldest first in every queue by default: the request that has waited
  // longest is on top. Y9: the teacher queues can be read newest first.
  const page = { take: APPROVALS_PAGE_SIZE };
  const oldestFirst = { ...page, order: "asc" as const };
  const newestFirst = { ...page, order: "desc" as const };
  const [
    changeRequests,
    sessionRequests,
    scheduleRequests,
    reservations,
    subjects,
    grades,
    systems,
    classGroups,
    rooms,
    roomLinks,
    terms,
    allBookings,
    offered,
    bringRequests,
  ] = await Promise.all([
    shows("classRequests")
      ? db.changeRequests.list({ status: "PENDING", type: "NEW_CLASS", ...byTeacher }, newest ? newestFirst : oldestFirst)
      : [],
    shows("sessionRequests")
      ? db.changeRequests.list({ status: "PENDING", type: "NEW_SESSION", ...byTeacher }, newest ? newestFirst : oldestFirst)
      : [],
    // Y10 (D-Y10): reschedule, cancel and end-class requests.
    shows("scheduleChanges")
      ? db.changeRequests.list({ status: "PENDING", type: { in: [...SCHEDULE_REQUEST_TYPES] }, ...byTeacher }, newest ? newestFirst : oldestFirst)
      : [],
    shows("enrolments") ? db.reservations.listPending(page) : [],
    shows("classRequests", "sessionRequests") ? db.subjects.list() : [],
    shows("classRequests", "sessionRequests") ? db.grades.list() : [],
    shows("classRequests", "sessionRequests") ? db.educationSystems.list() : [],
    shows("sessionRequests") ? db.classGroups.listForNewSession() : [],
    shows("classRequests", "sessionRequests", "scheduleChanges") ? db.rooms.list() : [],
    shows("classRequests", "sessionRequests", "scheduleChanges") ? db.roomLinks.list() : [],
    shows("classRequests") ? db.terms.listActive() : [],
    // F6 — pending single-session bookings; an expired one is left out.
    shows("bookings") ? db.sessionBookings.listPending() : [],
    // AA14 (U4): what this branch changed and the teacher has still to answer — not pending here, so in no count.
    showsOffers
      ? db.changeRequests.list(
          { status: "AWAITING_TEACHER", ...(tab === "all" ? {} : { type: OFFER_TYPE_OF_TAB[tab] }), ...byTeacher },
          oldestFirst,
        )
      : [],
    // ADD6 (D-ADD6-2): teachers asking to bring private students of their own.
    shows("privateStudents")
      ? db.changeRequests.list({ status: "PENDING", type: "BRING_STUDENTS", ...byTeacher }, newest ? newestFirst : oldestFirst)
      : [],
  ]);
  const bookings = allBookings.slice(0, APPROVALS_PAGE_SIZE);
  // ADD3 (D-ADD3-6): Contact on a student's request, when this branch already has a record of them with a phone.
  const contactable = await recordsWithPhone(
    prisma,
    ctx.center.id,
    ctxCan(ctx, "student.manage") ? [...reservations, ...bookings].map((request) => request.student.id) : [],
  );
  const withContact = ({ student }: { student: PersonNameFields & { id: string } }, actions: ReactNode) => {
    const record = contactable.get(student.id);
    if (!record) return actions;
    return (
      <div className="flex flex-col gap-2 lg:items-end">
        {actions}
        <ContactButton studentProfileId={record} name={displayName(student, locale)} place={{ kind: "request" }} className="w-full lg:w-64" />
      </div>
    );
  };
  // SEC-25: each queue shows one page; the rest wait behind it, counted.
  const moreNote = (shown: number, total: number) =>
    total > shown ? (
      <p className="text-sm text-text-secondary">{t("pageCapped", { shown, total })}</p>
    ) : null;

  // Y9 decision 5 — what staff see about each requester (this branch's own
  // reads only; the rating is the published, average-only aggregate).
  const profiles = await requesterProfiles(prisma, ctx.center.id, [
    ...requesterIds,
    ...changeRequests.map((request) => request.requestedBy),
    ...sessionRequests.map((request) => request.requestedBy),
    ...scheduleRequests.map((request) => request.requestedBy),
    ...bringRequests.map((request) => request.requestedBy),
  ]);
  // Y10: the sessions and classes the schedule requests name — this branch's own rows.
  const scheduleIds = { sessionIds: [] as string[], classGroupIds: [] as string[] };
  for (const request of scheduleRequests) {
    if (!isScheduleRequestType(request.type)) continue;
    const target = scheduleRequestTarget(request.type, request.payload);
    if (target.sessionId) scheduleIds.sessionIds.push(target.sessionId);
    if (target.classGroupId) scheduleIds.classGroupIds.push(target.classGroupId);
  }
  const scheduleTargets = await scheduleRequestTargets(prisma, ctx.center.id, scheduleIds);
  const requesterName = (id: string) => {
    const profile = profiles.get(id);
    return profile ? displayName(profile, locale) : tCommon("none");
  };

  // `subjects`/`grades` come from `scoped(ctx)`'s catalog collections, which
  // already resolve `.name` to this centre's own display-name override (or
  // the catalog entry's bilingual name).
  const subjectNameById = new Map(subjects.map((subject) => [subject.id, subject.name]));
  const gradeNameById = new Map(grades.map((grade) => [grade.id, grade.name]));
  const systemNameById = new Map(systems.map((system) => [system.id, system.name]));
  // A request from a non-member may name a subject/grade this branch has not
  // picked into its own catalog — fall back to the global entry's own name.
  const classDetails = changeRequests.map((request) => ({ request, details: readClassRequest(request.payload) }));
  const sessionDetails = sessionRequests.map((request) => ({ request, details: readSessionRequest(request.payload) }));
  const wantedSubjects = [...classDetails, ...sessionDetails]
    .map((entry) => entry.details.subjectId)
    .filter((id): id is string => Boolean(id) && !subjectNameById.has(id!));
  const wantedGrades = [...classDetails, ...sessionDetails]
    .map((entry) => entry.details.gradeId)
    .filter((id): id is string => Boolean(id) && !gradeNameById.has(id!));
  const wantedSystems = [...classDetails, ...sessionDetails]
    .map((entry) => entry.details.educationSystemId)
    .filter((id): id is string => Boolean(id) && !systemNameById.has(id!));
  if (wantedSystems.length > 0) {
    for (const row of await catalogSystemsByIds(prisma, wantedSystems)) systemNameById.set(row.id, catalogLabel(locale, row));
  }
  if (wantedSubjects.length > 0) {
    for (const row of await catalogSubjectsByIds(prisma, wantedSubjects)) subjectNameById.set(row.id, catalogLabel(locale, row));
  }
  if (wantedGrades.length > 0) {
    for (const row of await catalogGradesByIds(prisma, wantedGrades)) gradeNameById.set(row.id, catalogLabel(locale, row));
  }
  const classGroupById = new Map(classGroups.map((classGroup) => [classGroup.id, classGroup]));
  const roomNameById = new Map(rooms.map((room) => [room.id, room.name]));
  const activeRoomIds = new Set(rooms.filter((room) => room.active).map((room) => room.id));
  /** AA14 (U3) — the rooms a teacher would like, when the branch can still use them: the dialog opens on them. */
  const wishedRooms = (details: { preferredRoomId?: string | null; preferredExtraRoomIds?: string[] }) => {
    const ids = details.preferredRoomId ? [details.preferredRoomId, ...(details.preferredExtraRoomIds ?? [])] : [];
    return ids.length > 0 && ids.every((id) => activeRoomIds.has(id)) ? { roomId: ids[0], extraRoomIds: ids.slice(1) } : null;
  };
  const preferredRoomDetail = (details: { preferredRoomId?: string | null; preferredExtraRoomIds?: string[] }): RequestDetail | null =>
    details.preferredRoomId
      ? {
          label: t("teacherRequests.preferredRoom"),
          value: [details.preferredRoomId, ...(details.preferredExtraRoomIds ?? [])]
            .map((id) => roomNameById.get(id) ?? tCommon("none"))
            .join(" + "),
        }
      : null;

  const totalPending = counts.total;
  const tabCounts: Record<ApprovalsTab, number> = {
    all: counts.total,
    classRequests: counts.classRequests,
    sessionRequests: counts.sessionRequests,
    scheduleChanges: counts.scheduleChanges,
    privateStudents: counts.privateStudents,
    enrolments: counts.enrolments,
    bookings: counts.bookings,
  };

  const timeRange = (start: string, end: string) => formatTimeRange(start, end, locale);
  const money = (piastres: number | null) => (piastres === null ? null : formatMoney(piastres, locale));

  // The approve dialogs' shared inputs (the New class / New session dialogs'
  // own): this branch's offered catalog, rooms, terms, classes and defaults.
  const inactiveLabel = (name: string) => `${name} · ${tCommon("inactive")}`;
  const today = todayInTimezone(centreTimeZone(ctx.settings));
  const dialogData: ApproveDialogData = {
    catalog: buildCatalogPicker({ systems, grades, subjects }, inactiveLabel),
    systemDefaults: systemDefaultsById(systems),
    rooms: rooms.map((room) => ({ id: room.id, name: room.name, capacity: room.capacity, active: room.active })),
    roomLinks,
    terms: terms.map((term) => termOption(term, today)),
    classes: classGroups.map((classGroup): NewSessionClassOption => ({
      id: classGroup.id,
      label: sessionDisplayName(locale, { classGroup }),
      teacherId: classGroup.teacherId,
      roomId: classGroup.roomId ?? "",
      extraRoomIds: classGroup.roomId ? classGroup.extraRooms.map((extra) => extra.roomId) : [],
      slots: classGroup.schedules,
    })),
    defaults: {
      lateThresholdMinutes: ctx.settings?.defaultLateThreshold ?? 10,
      openToRequests: openToTeacherRequests(ctx.settings),
    },
    todayIso: dateKey(today),
    noneLabel: tCommon("none"),
  };
  const canApproveClass = ctxCan(ctx, "class.manage");
  const canApproveSession = ctxCan(ctx, "session.manage");

  /** Who asked (Y9 decision 5) — and the phone a non-member gave with the request. */
  const teacherFacts = (profile: RequesterProfile | undefined, givenPhone: string | null): RequestDetail[] => {
    if (!profile) return [];
    const phone = profile.member ? profile.phone : givenPhone;
    return [
      { label: t("teacherRequests.email"), value: profile.email ?? tCommon("none"), ltr: true },
      { label: t("teacherRequests.phone"), value: phone ? formatPhone(phone) : tCommon("none"), ltr: true },
      {
        label: t("teacherRequests.here"),
        value: profile.member
          ? // AA2 (T52): the switch as it reads on the teacher's page — on while the branch is open to any teacher.
            requestsAllowed(profile.trusted, ctx.settings)
            ? t("teacherRequests.memberTrusted")
            : t("teacherRequests.memberNotTrusted")
          : t("teacherRequests.notMember"),
      },
      {
        label: t("teacherRequests.rating"),
        value: profile.ratingAverage === null ? t("teacherRequests.noRating") : formatNumber(profile.ratingAverage, locale),
      },
      { label: t("teacherRequests.classesHere"), value: formatNumber(profile.classesHere, locale) },
    ];
  };
  const withValue = (details: (RequestDetail | null)[]) => details.filter((detail): detail is RequestDetail => detail !== null);
  const teacherOptions = requesterIds
    .map((id) => ({ value: id, label: requesterName(id) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  // The Teacher filter and the sort are the teacher queues' (All, Class and Session requests).
  const showFilters = shows("classRequests", "sessionRequests", "scheduleChanges", "privateStudents");

  const needsPermission = (
    <p className="text-xs text-text-secondary lg:w-64">{t("teacherRequests.needsPermission")}</p>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle", { count: totalPending })} />

      <QueueTabs
        tabs={APPROVALS_TABS.map((key) => ({
          key,
          label: t(`tabs.${key}`),
          count: tabCounts[key],
        }))}
        active={tab}
        basePath={ROUTES.centerApprovals}
        label={t("tabsLabel")}
        selectLabel={t("tabsSelectLabel")}
        keep={{ teacher: teacherFilter, sort: newest ? "newest" : null }}
      />

      {showFilters ? (
        <ApprovalFilters
          teacher={teacherFilter ?? ""}
          sort={newest ? "newest" : "oldest"}
          teachers={teacherOptions}
          resetHref={tab === "all" ? ROUTES.centerApprovals : `${ROUTES.centerApprovals}?type=${tab}`}
        />
      ) : null}

      <ResultsRegion>
      {tab === "all" && totalPending === 0 ? (
        <EmptyState
          icon={<ClipboardCheck />}
          tone="success"
          title={t("empty")}
          description={t("emptyHint")}
          action={
            <LinkButton href={ROUTES.centerTeachers}>{t("emptyAction")}</LinkButton>
          }
        />
      ) : (
        <div className="flex flex-col gap-8">
          {shows("classRequests") ? (
          <section className="flex flex-col gap-3">
            <SectionHeader
              title={t("changeRequests.title")}
              description={t("changeRequests.description")}
            />
            {classDetails.length === 0 ? (
              <EmptyState
                compact
                icon={<ClipboardCheck />}
                title={teacherFilter ? t("teacherRequests.emptyFiltered") : t("changeRequests.empty")}
                description={t("changeRequests.emptyHint")}
              />
            ) : (
              classDetails.map(({ request, details }) => {
                const profile = profiles.get(request.requestedBy);
                const member = profile?.member ?? false;
                const name = requesterName(request.requestedBy);
                const catalogLine = [
                  details.subjectId ? subjectNameById.get(details.subjectId) : null,
                  details.gradeId ? gradeNameById.get(details.gradeId) : null,
                  details.educationSystemId ? systemNameById.get(details.educationSystemId) : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const prefill: ClassRequestPrefill = {
                  id: request.id,
                  teacher: { userId: request.requestedBy, name, member },
                  rows: details.slots,
                  values: {
                    ...(details.educationSystemId ? { educationSystemId: details.educationSystemId } : {}),
                    ...(details.subjectId ? { subjectId: details.subjectId } : {}),
                    ...(details.gradeId ? { gradeId: details.gradeId } : {}),
                    ...(details.proposedPrice !== null ? { price: piastresToInputValue(details.proposedPrice) } : {}),
                    ...(details.lateThresholdMinutes !== null ? { lateThresholdMinutes: String(details.lateThresholdMinutes) } : {}),
                    ...(details.requiresConfirmation !== null ? { requiresConfirmation: details.requiresConfirmation } : {}),
                    ...(details.sessionBookingMode ? { sessionBookingMode: details.sessionBookingMode } : {}),
                    ...(details.startDate && details.endDate ? { startDate: details.startDate, endDate: details.endDate } : {}),
                    ...wishedRooms(details),
                  },
                };

                return (
                  <div key={request.id} className="flex flex-col gap-2">
                    <RequestCard
                      kind={member ? "class" : "onboarding"}
                      kindLabel={t(member ? "kinds.class" : "kinds.onboarding")}
                      requesterName={name}
                      viaAssistantLabel={request.viaAssistant ? t("viaAssistant") : null}
                      headline={[member ? t("changeRequests.headline") : t("onboarding.headline"), catalogLine]
                        .filter(Boolean)
                        .join(" — ")}
                      requestedOn={t("changeRequests.requestedOn", {
                        date: formatDate(request.createdAt, locale),
                      })}
                      details={withValue([
                        {
                          label: t("teacherRequests.weekly"),
                          value:
                            details.slots
                              .map((slot) => `${dayNames[slot.dayOfWeek]} ${timeRange(slot.startTime, slot.endTime)}`)
                              .join(" · ") || tCommon("none"),
                        },
                        details.startDate && details.endDate
                          ? {
                              label: t("teacherRequests.period"),
                              value: formatDayRange(
                                new Date(`${details.startDate}T00:00:00.000Z`),
                                new Date(`${details.endDate}T00:00:00.000Z`),
                                locale,
                              ),
                            }
                          : null,
                        preferredRoomDetail(details),
                        details.proposedPrice !== null
                          ? { label: t("teacherRequests.proposedPrice"), value: money(details.proposedPrice)! }
                          : null,
                        details.lateThresholdMinutes !== null
                          ? {
                              label: t("changeRequests.fields.lateThreshold"),
                              value: formatNumber(details.lateThresholdMinutes, locale),
                            }
                          : null,
                        details.requiresConfirmation !== null
                          ? {
                              label: t("teacherRequests.enrolment"),
                              value: details.requiresConfirmation
                                ? t("teacherRequests.enrolmentApproval")
                                : t("teacherRequests.enrolmentInstant"),
                            }
                          : null,
                        details.sessionBookingMode
                          ? {
                              label: t("teacherRequests.bookingMode"),
                              value: t(`teacherRequests.booking.${details.sessionBookingMode}`),
                            }
                          : null,
                      ])}
                      requester={teacherFacts(profile, details.contactPhone)}
                      requesterTitle={t("teacherRequests.aboutTeacher")}
                      note={details.note}
                      actions={
                        canApproveClass && (member || ctxCan(ctx, "teacher.manage")) ? (
                          <TeacherRequestActions kind="class" prefill={prefill} data={dialogData} />
                        ) : (
                          needsPermission
                        )
                      }
                    />
                    {!member ? (
                      <FormMessage tone="info" className="text-xs">
                        {t("onboarding.hint")}
                      </FormMessage>
                    ) : null}
                  </div>
                );
              })
            )}
            {moreNote(classDetails.length, counts.classRequests)}
          </section>
          ) : null}

          {shows("sessionRequests") ? (
          <section className="flex flex-col gap-3">
            <SectionHeader
              title={t("sessionRequests.title")}
              description={t("sessionRequests.description")}
            />
            {sessionDetails.length === 0 ? (
              <EmptyState
                compact
                icon={<ClipboardCheck />}
                title={teacherFilter ? t("teacherRequests.emptyFiltered") : t("sessionRequests.empty")}
                description={t("sessionRequests.emptyHint")}
              />
            ) : (
              sessionDetails.map(({ request, details }) => {
                const profile = profiles.get(request.requestedBy);
                const member = profile?.member ?? false;
                const name = requesterName(request.requestedBy);
                const classGroup = details.classGroupId ? classGroupById.get(details.classGroupId) : undefined;
                const classLabel = classGroup ? classDisplayName(locale, classGroup) : null;
                const oneOff = !details.classGroupId;
                const headlineTarget = oneOff
                  ? [
                      details.title,
                      details.subjectId ? subjectNameById.get(details.subjectId) : null,
                      details.gradeId ? gradeNameById.get(details.gradeId) : null,
                      details.educationSystemId ? systemNameById.get(details.educationSystemId) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : classLabel ?? t("sessionRequests.classGone");
                const preferred = wishedRooms(details);
                const prefill: SessionRequestPrefill = {
                  id: request.id,
                  mode: oneOff ? "oneOff" : "class",
                  teacher: { userId: request.requestedBy, name, member },
                  classGroupId: details.classGroupId,
                  classLabel,
                  date: details.date,
                  startTime: details.startTime,
                  endTime: details.endTime,
                  roomId: preferred?.roomId ?? (classGroup?.roomId || null),
                  extraRoomIds:
                    preferred?.extraRoomIds ?? (classGroup?.roomId ? classGroup.extraRooms.map((extra) => extra.roomId) : []),
                  title: details.title ?? "",
                  subjectId: details.subjectId ?? "",
                  gradeId: details.gradeId ?? "",
                  educationSystemId: details.educationSystemId ?? "",
                  price: details.proposedPrice !== null ? piastresToInputValue(details.proposedPrice) : "",
                  kind: details.kind,
                };

                return (
                  <RequestCard
                    key={request.id}
                    kind={member ? "session" : "onboarding"}
                    kindLabel={t(member ? (oneOff ? "kinds.oneOff" : "kinds.session") : "kinds.onboarding")}
                    requesterName={name}
                    viaAssistantLabel={request.viaAssistant ? t("viaAssistant") : null}
                    headline={[
                      oneOff ? t("teacherRequests.oneOffHeadline") : t("sessionRequests.headline"),
                      headlineTarget,
                      // Y16, BUG7: the teacher asked for a revision or an exam.
                      details.kind !== "REGULAR" ? t(`sessionRequests.kindMark.${details.kind}`) : null,
                    ]
                      .filter(Boolean)
                      .join(" — ")}
                    requestedOn={t("changeRequests.requestedOn", {
                      date: formatDate(request.createdAt, locale),
                    })}
                    details={withValue([
                      details.date
                        ? {
                            label: t("sessionRequests.fields.date"),
                            value: formatDate(new Date(`${details.date}T00:00:00.000Z`), locale),
                          }
                        : null,
                      details.startTime && details.endTime
                        ? {
                            label: t("changeRequests.fields.time"),
                            value: timeRange(details.startTime, details.endTime),
                            ltr: true,
                          }
                        : null,
                      preferredRoomDetail(details),
                      details.proposedPrice !== null
                        ? { label: t("teacherRequests.proposedPrice"), value: money(details.proposedPrice)! }
                        : null,
                    ])}
                    requester={teacherFacts(profile, details.contactPhone)}
                    requesterTitle={t("teacherRequests.aboutTeacher")}
                    note={details.note}
                    actions={
                      canApproveSession && (member || ctxCan(ctx, "teacher.manage")) ? (
                        <TeacherRequestActions kind="session" prefill={prefill} data={dialogData} />
                      ) : (
                        needsPermission
                      )
                    }
                  />
                );
              })
            )}
            {moreNote(sessionDetails.length, counts.sessionRequests)}
          </section>
          ) : null}

          {shows("scheduleChanges") ? (
          <section className="flex flex-col gap-3">
            <SectionHeader title={t("scheduleRequests.title")} description={t("scheduleRequests.description")} />
            {scheduleRequests.length === 0 ? (
              <EmptyState
                compact
                icon={<ClipboardCheck />}
                title={teacherFilter ? t("teacherRequests.emptyFiltered") : t("scheduleRequests.empty")}
                description={t("scheduleRequests.emptyHint")}
              />
            ) : (
              scheduleRequests.map((request) => {
                if (!isScheduleRequestType(request.type)) return null;
                const type = request.type;
                const summary = summarizeScheduleRequest(locale, { type, payload: request.payload }, scheduleTargets);
                const profile = profiles.get(request.requestedBy);
                const name = requesterName(request.requestedBy);
                const session = summary.sessionId ? scheduleTargets.sessions.get(summary.sessionId) : undefined;
                const classGroup = summary.classGroupId ? scheduleTargets.classes.get(summary.classGroupId) : undefined;
                const target = summary.target ?? t("scheduleRequests.targetGone");
                const context = [target, summary.current].filter(Boolean).join(" — ");
                // D-07: a session holding an active payment can't be moved or cancelled until staff void or refund.
                const holdsPayments = type !== "END_CLASS" && (session?._count.payments ?? 0) > 0;
                const canApprove =
                  type === "RESCHEDULE_SESSION"
                    ? canApproveSession
                    : type === "CANCEL_SESSION"
                      ? ctxCan(ctx, "session.cancel")
                      : canApproveClass;
                const reschedule = type === "RESCHEDULE_SESSION" ? readRescheduleRequest(request.payload) : null;
                const wished = reschedule ? wishedRooms(reschedule) : null;
                let actions: ReactNode = needsPermission;
                if (canApprove && type === "RESCHEDULE_SESSION" && session && reschedule) {
                  actions = (
                    <ScheduleRequestCardActions
                      kind="reschedule"
                      id={request.id}
                      sessionId={session.id}
                      teacherId={session.teacherId}
                      classGroupId={session.classGroupId}
                      proposed={{ date: reschedule.date, startTime: reschedule.startTime, endTime: reschedule.endTime }}
                      roomSet={{
                        rooms: dialogData.rooms,
                        roomLinks,
                        roomId: wished?.roomId ?? session.roomId ?? "",
                        extraRoomIds: wished?.extraRoomIds ?? (session.roomId ? session.extraRooms.map((extra) => extra.roomId) : []),
                        noneLabel: tCommon("none"),
                      }}
                      context={context}
                    />
                  );
                } else if (canApprove && type === "CANCEL_SESSION") {
                  actions = <ScheduleRequestCardActions kind="cancel" id={request.id} context={context} />;
                } else if (canApprove && type === "END_CLASS") {
                  actions = (
                    <ScheduleRequestCardActions kind="endClass" id={request.id} context={target} lastDate={summary.lastDate ?? ""} />
                  );
                } else if (canApprove) {
                  // The session is gone: only a decline is left.
                  actions = <ScheduleRequestCardActions kind="cancel" id={request.id} context={target} />;
                }
                return (
                  <div key={request.id} className="flex flex-col gap-2">
                    <RequestCard
                      kind="schedule"
                      kindLabel={t(`kinds.${type}`)}
                      requesterName={name}
                      viaAssistantLabel={request.viaAssistant ? t("viaAssistant") : null}
                      headline={[t(`scheduleRequests.headline.${type}`), target].join(" — ")}
                      requestedOn={t("changeRequests.requestedOn", { date: formatDate(request.createdAt, locale) })}
                      details={withValue([
                        summary.current ? { label: t("scheduleRequests.currentSlot"), value: summary.current } : null,
                        summary.proposed ? { label: t("scheduleRequests.proposedSlot"), value: summary.proposed } : null,
                        reschedule ? preferredRoomDetail(reschedule) : null,
                        summary.lastDate ? { label: t("scheduleRequests.lastDate"), value: summary.lastDate } : null,
                        classGroup
                          ? { label: t("teacherRequests.period"), value: formatDayRange(classGroup.startDate, classGroup.endDate, locale) }
                          : null,
                      ])}
                      requester={teacherFacts(profile, null)}
                      requesterTitle={t("teacherRequests.aboutTeacher")}
                      note={summary.reason}
                      actions={actions}
                    />
                    {holdsPayments ? (
                      <FormMessage tone="warning" className="text-xs">
                        {t("scheduleRequests.hasPaymentsHint")}
                      </FormMessage>
                    ) : null}
                  </div>
                );
              })
            )}
            {moreNote(scheduleRequests.length, counts.scheduleChanges)}
          </section>
          ) : null}

          {/* On All only when one waits: most branches never get this request. */}
          {tab === "privateStudents" || (tab === "all" && bringRequests.length > 0) ? (
          <section className="flex flex-col gap-3">
            <SectionHeader title={t("privateStudents.title")} description={t("privateStudents.description")} />
            {bringRequests.length === 0 ? (
              <EmptyState
                compact
                icon={<ClipboardCheck />}
                title={teacherFilter ? t("teacherRequests.emptyFiltered") : t("privateStudents.empty")}
                description={t("privateStudents.emptyHint")}
              />
            ) : (
              bringRequests.map((request) => {
                const name = requesterName(request.requestedBy);
                return (
                  <RequestCard
                    key={request.id}
                    kind="privateStudents"
                    kindLabel={t("kinds.BRING_STUDENTS")}
                    requesterName={name}
                    headline={t("privateStudents.headline")}
                    requestedOn={t("changeRequests.requestedOn", { date: formatDate(request.createdAt, locale) })}
                    requester={teacherFacts(profiles.get(request.requestedBy), null)}
                    requesterTitle={t("teacherRequests.aboutTeacher")}
                    note={readBringRequest(request.payload).note}
                    actions={canApproveClass ? <BringRequestCardActions id={request.id} teacher={name} /> : needsPermission}
                  />
                );
              })
            )}
            {moreNote(bringRequests.length, counts.privateStudents)}
          </section>
          ) : null}

          {shows("enrolments") ? (
          <section className="flex flex-col gap-3">
            <SectionHeader
              title={t("reservations.title")}
              description={t("reservations.description")}
            />
            {reservations.length === 0 ? (
              <EmptyState
                compact
                icon={<ClipboardCheck />}
                title={t("reservations.empty")}
                description={t("reservations.emptyHint")}
              />
            ) : (
              reservations.map((reservation) => {
                const classLabel = classDisplayName(locale, reservation.classGroup, tCommon("none"));

                return (
                  <RequestCard
                    key={reservation.id}
                    kind="reservation"
                    kindLabel={t("kinds.reservation")}
                    requesterName={displayName(reservation.student, locale)}
                    headline={[t("reservations.headline"), classLabel].join(" — ")}
                    requestedOn={t("reservations.requestedOn", {
                      date: formatDate(reservation.requestedAt, locale),
                    })}
                    details={[
                      {
                        label: t("reservations.priceLabel"),
                        value: formatMoney(reservation.classGroup.price, locale),
                      },
                    ]}
                    actions={withContact(reservation, <ReservationActions id={reservation.id} />)}
                  />
                );
              })
            )}
            {moreNote(reservations.length, counts.enrolments)}
          </section>
          ) : null}

          {shows("bookings") ? (
          <section className="flex flex-col gap-3">
            <SectionHeader title={t("bookings.title")} description={t("bookings.description")} />
            {bookings.length === 0 ? (
              <EmptyState
                compact
                icon={<ClipboardCheck />}
                title={t("bookings.empty")}
                description={t("bookings.emptyHint")}
              />
            ) : (
              bookings.map((booking) => {
                // Y16: a one-time revision is named by its own title (the one naming rule).
                const classLabel = sessionDisplayName(locale, booking.session) || tCommon("none");
                return (
                  <RequestCard
                    key={booking.id}
                    kind="booking"
                    kindLabel={t("kinds.booking")}
                    requesterName={displayName(booking.student, locale)}
                    headline={[t("bookings.headline"), classLabel].join(" — ")}
                    requestedOn={t("reservations.requestedOn", {
                      date: formatDate(booking.requestedAt, locale),
                    })}
                    details={[
                      { label: t("sessionRequests.fields.date"), value: formatDate(booking.session.date, locale) },
                      {
                        label: t("changeRequests.fields.time"),
                        value: timeRange(booking.session.startTime, booking.session.endTime),
                        ltr: true,
                      },
                      { label: t("reservations.priceLabel"), value: formatMoney(booking.session.priceSnapshot, locale) },
                    ]}
                    actions={withContact(
                      booking,
                      <BookingActions
                        id={booking.id}
                        approveAction={approveBookingAction}
                        declineAction={declineBookingAction}
                      />,
                    )}
                  />
                );
              })
            )}
            {moreNote(bookings.length, counts.bookings)}
          </section>
          ) : null}
        </div>
      )}
      {offered.length > 0 ? (
        <div className="mt-8">
          <WaitingForTeacher centerId={ctx.center.id} requests={offered} />
        </div>
      ) : null}
      </ResultsRegion>
    </div>
  );
}
