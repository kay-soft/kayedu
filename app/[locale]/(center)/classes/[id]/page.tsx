import { notFound } from "next/navigation";
import { AlertTriangle, CalendarRange, DoorOpen, Printer } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { EditClassDialog } from "@/app/[locale]/(center)/classes/[id]/class-profile-form";
import {
  ClassRoster,
  EnrolCandidates,
  type BlockedRow,
  type EnrollCandidate,
  type RosterRow,
} from "@/app/[locale]/(center)/classes/[id]/class-roster";
import {
  ScheduleBuilder,
  type ScheduleSlotRow,
} from "@/app/[locale]/(center)/classes/[id]/schedule-builder";
import { AddStudentDialog } from "@/app/[locale]/(center)/students/add-student-dialog";
import { searchEnrollCandidatesAction } from "@/app/[locale]/(center)/classes/actions";
import { removeClassCoverAction, updateClassCoverAction } from "@/app/[locale]/(center)/classes/cover-actions";
import { ROSTER_SEARCH_INPUT_ID } from "@/components/center/search-input-ids";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { ActionBar } from "@/components/shared/action-bar";
import { DetailCard, DetailLayout } from "@/components/shared/detail-layout";
import { DetailRow } from "@/components/shared/field";
import { ImagePreview } from "@/components/shared/image-preview";
import { ImageUploadForm } from "@/components/shared/image-upload-form";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { classSessionCounts, keptClassSessions } from "@/lib/db/class-sessions";
import { prisma } from "@/lib/db/client";
import { privateLabels } from "@/lib/db/private-label";
import { classRoomSetFrom } from "@/lib/db/room-sets";
import { scoped } from "@/lib/db/scoped";
import { formatDay, formatDayRange, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { mediaUploadsEnabled } from "@/lib/media";
import { ROUTES } from "@/lib/routes";
import { MAX_COVER_BYTES, classImageSrc } from "@/lib/storage-paths";
import { piastresToInputValue } from "@/lib/money";
import { buildCatalogPicker } from "@/lib/catalog-picker";
import { systemDefaultsById } from "@/lib/catalog";
import { classDisplayName } from "@/lib/session-label";
import { newStudentOptions } from "@/lib/new-student-prefill";
import { classSeatLimit, effectiveRoomIds, isOverRoomCapacity } from "@/lib/rooms";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { termOption } from "@/lib/term-options";
import { Link } from "@/lib/i18n/navigation";
import { ResultsRegion } from "@/components/shared/results-region";
import { displayName, localDisplayName, localPersonName, otherLanguageName } from "@/lib/person-name";
import { teacherDefaultSubject } from "@/lib/teacher-subject";

const MAX_CANDIDATES = 8;

/**
 * One class at this center (spec §4.1 item 3): its config, its period and
 * weekly schedule (docs/04 §9 "Class Schedule Builder"), its sessions, and
 * its roster. R4: the "Sessions" card shows the period, how many sessions it
 * has, and any upcoming session kept after an edit because it already
 * carries records or custom changes — there is no generator to run.
 *
 * R10b layout (docs/04 §5 "Detail page"): a header with the class name,
 * teacher, rooms, period and active state and **Edit class** as its action bar;
 * the kept-sessions warning, when there is one, directly under it; a main
 * column of the weekly schedule and the roster; a side column of the key facts
 * and the sessions summary, which stays in view beside a long roster.
 *
 * The id in the URL is resolved through the scoped helper, so a class id
 * from another center resolves to "not found", never to a row (docs/02 §5).
 */
export default async function ClassDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "class.manage");

  const locale = await getLocale();
  const { id } = await params;
  const { q } = await searchParams;
  const query = (q ?? "").trim();

  const db = scoped(ctx);
  const t = await getTranslations("Classes");
  const tCommon = await getTranslations("Settings.common");
  const tReport = await getTranslations("StudentReport");

  // Every read below is keyed by the URL id and the centre, none by the class
  // row itself except the teacher — so they go out together with the class
  // lookup instead of after it (docs/08 §4.6.2). A class id from another
  // centre still resolves to "not found": the scoped helper returns null and
  // the other results are simply dropped.
  const classGroupPromise = db.classGroups.findDetailById(id);
  const teacherPromise = classGroupPromise.then((found) =>
    found ? db.teachers.findByUserId(found.teacherId) : null,
  );
  const [
    classGroup,
    teacher,
    teachers,
    subjects,
    grades,
    educationSystems,
    rooms,
    roomLinks,
    enrollments,
    classBlocks,
    terms,
    sessionCounts,
    kept,
  ] = await Promise.all([
    classGroupPromise,
    teacherPromise,
    db.teachers.list({ active: true }),
    db.subjects.list(),
    db.grades.list(),
    db.educationSystems.list(),
    db.rooms.list(),
    db.roomLinks.list(),
    db.enrollments.listForClass(id),
    db.studentBlocks.list({ scope: "CLASS", refId: id }),
    db.terms.listActive(),
    classSessionCounts(prisma, ctx.center.id, [id]),
    keptClassSessions(prisma, ctx.center.id, id),
  ]);
  if (!classGroup) notFound();
  const today = todayInTimezone(centreTimeZone(ctx.settings));
  const sessionCount = sessionCounts.get(id) ?? 0;

  const enrolled = enrollments.filter((enrollment) => enrollment.status === "ACTIVE");
  // ADD6 (D-ADD6-4): of a teacher's private students here, whose they are.
  const privateOf = await privateLabels(prisma, ctx.center.id, enrolled.map((enrollment) => enrollment.studentProfile), locale);
  const roster: RosterRow[] = enrolled.map((enrollment) => ({
      enrollmentId: enrollment.id,
      studentProfileId: enrollment.studentProfileId,
      name: displayName(localPersonName(enrollment.studentProfile, enrollment.studentProfile.user), locale),
      studentCode: enrollment.studentProfile.studentCode,
      privateOf: privateOf.get(enrollment.studentProfileId)?.teachers,
    }));

  const excludedStudentIds = new Set(
    enrollments
      .filter((enrollment) => enrollment.status !== "REMOVED")
      .map((enrollment) => enrollment.studentProfileId),
  );

  const blockedUserIds = classBlocks.map((block) => block.blockedUserId);
  const blockedProfiles =
    blockedUserIds.length > 0
      ? await db.students.list({ userId: { in: blockedUserIds } })
      : [];
  const profileByUserId = new Map(
    blockedProfiles.map((profile) => [profile.userId, profile]),
  );

  const blocked: BlockedRow[] = classBlocks.map((block) => {
    const profile = profileByUserId.get(block.blockedUserId);
    return {
      blockId: block.id,
      studentProfileId: profile?.id ?? null,
      name: profile
        ? localDisplayName(profile, profile.user, locale)
        : t("roster.unknownStudent"),
      studentCode: profile?.studentCode ?? null,
      reason: block.reason,
    };
  });

  const candidates: EnrollCandidate[] =
    query.length > 0
      ? (
          await db.students.search({
            query,
            where: {
              active: true,
              ...(excludedStudentIds.size > 0
                ? { NOT: { id: { in: [...excludedStudentIds] } } }
                : {}),
            },
            take: MAX_CANDIDATES,
          })
        ).map((profile) => ({
          studentProfileId: profile.id,
          name: localDisplayName(profile, profile.user, locale),
          studentCode: profile.studentCode,
        }))
      : [];

  // R3 — the class's room set and the seats it adds up to (its enrolment cap).
  const roomSet = classRoomSetFrom(classGroup);

  const schedules: ScheduleSlotRow[] = classGroup.schedules.map((schedule) => ({
    id: schedule.id,
    dayOfWeek: schedule.dayOfWeek,
    startTime: schedule.startTime,
    endTime: schedule.endTime,
  }));

  // A picker offers only what is on offer here (R8, U3) — except the values
  // this class already has, which stay selectable (and labelled) so the class
  // can be saved unchanged, its subject still under its grade.
  const catalog = buildCatalogPicker(
    { systems: educationSystems, grades, subjects },
    (name) => `${name} · ${tCommon("inactive")}`,
    classGroup,
  );

  const teacherOptions = teachers.map((row) => ({
    value: row.userId,
    label: localDisplayName(row, row.user, locale),
    altLabel: otherLanguageName(localPersonName(row, row.user), locale),
    phone: row.phone,
    defaultSubjectId: teacherDefaultSubject(row),
  }));
  // A class whose teacher has since been deactivated still shows them as
  // chosen (and can be saved unchanged) instead of an empty picker.
  if (teacher && !teacherOptions.some((option) => option.value === classGroup.teacherId)) {
    teacherOptions.push({
      value: classGroup.teacherId,
      label: `${localDisplayName(teacher, teacher.user, locale)} · ${tCommon("inactive")}`,
      altLabel: otherLanguageName(localPersonName(teacher, teacher.user), locale),
      phone: teacher.phone,
      defaultSubjectId: teacherDefaultSubject(teacher),
    });
  }


  const roomNames = roomSet.rooms.map((room) => room.name).join(" + ");
  const showCut = ctxCan(ctx, "center.profit.view");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={classDisplayName(locale, classGroup, t("columns.untitled"))}
        description={teacher ? localDisplayName(teacher, teacher.user, locale) : tCommon("none")}
        back={{ href: ROUTES.centerClasses, label: t("backToList") }}
        meta={
          <>
            <Badge variant={classGroup.active ? "success" : "neutral"}>
              {classGroup.active ? tCommon("active") : tCommon("inactive")}
            </Badge>
            <span className="inline-flex items-center gap-1.5">
              <CalendarRange className="size-4 text-text-muted" aria-hidden />
              {formatDayRange(classGroup.startDate, classGroup.endDate, locale)}
            </span>
            {roomNames ? (
              <span className="inline-flex items-center gap-1.5">
                <DoorOpen className="size-4 text-text-muted" aria-hidden />
                {roomNames}
              </span>
            ) : null}
          </>
        }
        action={
          <ActionBar inHeader>
            {/* ADD4 (D-ADD4-6): a page for each student's parent. */}
            {roster.length > 0 && ctxCan(ctx, "student.manage") && !ctx.support ? (
              <LinkButton href={ROUTES.centerClassReport(classGroup.id)} prefetch={false} className="w-full sm:w-auto">
                <Printer className="size-4" aria-hidden />
                {tReport("classOpen")}
              </LinkButton>
            ) : null}
            <EditClassDialog
              classGroupId={classGroup.id}
              values={{
                teacherId: classGroup.teacherId,
                subjectId: classGroup.subjectId ?? "",
                gradeId: classGroup.gradeId ?? "",
                educationSystemId: classGroup.educationSystemId ?? "",
                roomId: classGroup.roomId ?? "",
                extraRoomIds: classGroup.roomId
                  ? classGroup.extraRooms.map((extra) => extra.roomId)
                  : [],
                price: piastresToInputValue(classGroup.price),
                centerShareType: classGroup.centerShareType,
                centerShareValue:
                  classGroup.centerShareType === "FIXED"
                    ? piastresToInputValue(classGroup.centerShareValue)
                    : String(classGroup.centerShareValue),
                lateThresholdMinutes: String(classGroup.lateThresholdMinutes),
                acceptsNewStudents: classGroup.acceptsNewStudents,
                requiresConfirmation: classGroup.requiresConfirmation,
                sessionBookingMode: classGroup.sessionBookingMode,
                overCapacityEnabled: classGroup.overCapacityEnabled,
                maxStudents: classGroup.maxStudents === null ? "" : String(classGroup.maxStudents),
                startDate: dateKey(classGroup.startDate),
                endDate: dateKey(classGroup.endDate),
                termId: classGroup.termId ?? "",
              }}
              teachers={teacherOptions}
              catalog={catalog}
              systemDefaults={systemDefaultsById(educationSystems)}
              rooms={rooms.map((room) => ({
                id: room.id,
                name: room.name,
                capacity: room.capacity,
                active: room.active,
              }))}
              roomLinks={roomLinks}
              terms={terms.map((term) => termOption(term, today))}
              noneLabel={tCommon("none")}
              canDelete={ctxCan(ctx, "class.delete")}
              active={classGroup.active}
              slots={schedules.map(({ dayOfWeek, startTime, endTime }) => ({ dayOfWeek, startTime, endTime }))}
            />
          </ActionBar>
        }
      />

      {kept.length > 0 ? (
        <div
          className="flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning-bg p-4 text-sm text-warning-fg"
          role="status"
        >
          <p className="font-medium">{t("sessionsSync.kept", { count: kept.length })}</p>
          <ul className="grid gap-x-6 gap-y-1 ps-5 text-text-primary sm:grid-cols-2">
            {kept.slice(0, 10).map((session) => (
              <li key={session.sessionId} className="list-disc">
                <Link href={ROUTES.centerSession(session.sessionId)} className="hover:underline">
                  {formatDay(new Date(`${session.date}T00:00:00.000Z`), locale)} ·{" "}
                  {formatTimeRange(session.startTime, session.endTime, locale)}
                </Link>
              </li>
            ))}
          </ul>
          {kept.length > 10 ? (
            <p className="text-xs">{t("sessions.keptMore", { count: kept.length - 10 })}</p>
          ) : null}
          <p className="text-xs text-text-secondary">{t("sessions.keptHint")}</p>
        </div>
      ) : null}

      <DetailLayout
        split="xl"
        main={
          <>
            <DetailCard title={t("schedule.title")} description={t("schedule.description")}>
              <ScheduleBuilder
                classGroupId={classGroup.id}
                slots={schedules}
                busyContext={{
                  roomIds: effectiveRoomIds(
                    classGroup.roomId,
                    classGroup.extraRooms.map((extra) => extra.roomId),
                  ),
                  teacherId: classGroup.teacherId,
                  startDate: dateKey(classGroup.startDate),
                  endDate: dateKey(classGroup.endDate),
                }}
              />
            </DetailCard>

            <DetailCard title={t("cover.title")} description={t("cover.description")}>
              <div className="@container">
              <div className="grid gap-4 @lg:grid-cols-2 @lg:items-start">
              <div className="flex min-w-0 flex-col gap-4">
              <ImagePreview
                src={classImageSrc(ctx.center.id, classGroup.id, {
                  coverKey: classGroup.coverKey,
                  teacherPhotoKey: teacher?.photoKey,
                })}
                emptyLabel={t("cover.none")}
              />
              <p className="text-xs text-text-muted">
                {classGroup.coverKey ? t("cover.showingCover") : teacher?.photoKey ? t("cover.showingTeacher") : t("cover.showingGenerated")}
              </p>
              </div>
              <div className="flex min-w-0 flex-col gap-3">
              <ImageUploadForm
                kind="classCover"
                enabled={mediaUploadsEnabled()}
                hasImage={Boolean(classGroup.coverKey)}
                uploadAction={updateClassCoverAction}
                removeAction={removeClassCoverAction}
                fields={{ classGroupId: classGroup.id }}
                fieldName="cover"
                maxBytes={MAX_COVER_BYTES}
                maxEdge={1280}
              />
              </div>
              </div>
              </div>
            </DetailCard>
          </>
        }
        side={
          <>
            <DetailCard
              title={t("context.title")}
              description={t("context.description")}
              contentClassName="gap-0"
            >
              <DetailRow label={t("fields.room")} value={roomNames || tCommon("none")} />
              <DetailRow
                label={t("fields.seats")}
                value={
                  roomSet.capacity > 0
                    ? t("fields.seatsValue", {
                        enrolled: formatNumber(roster.length, locale),
                        seats: formatNumber(roomSet.capacity, locale),
                      })
                    : t("fields.seatsUnlimited", { enrolled: formatNumber(roster.length, locale) })
                }
              />
              {/* Y6 (D-Y06): more students than the room holds — allowed, flagged amber. */}
              {isOverRoomCapacity(roster.length, roomSet.capacity) ? (
                <p
                  role="status"
                  className="my-1 flex items-start gap-1.5 rounded-lg bg-warning-bg px-3 py-2 text-xs font-medium text-warning-fg"
                >
                  <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
                  {t("fields.overRoomCapacity", {
                    enrolled: formatNumber(roster.length, locale),
                    seats: formatNumber(roomSet.capacity, locale),
                  })}
                </p>
              ) : null}
              {classGroup.overCapacityEnabled ? (
                <DetailRow
                  label={t("fields.maxStudents")}
                  value={
                    classSeatLimit(roomSet.capacity, classGroup) > 0
                      ? formatNumber(classSeatLimit(roomSet.capacity, classGroup), locale)
                      : t("fields.maxStudentsNone")
                  }
                />
              ) : null}
              <DetailRow label={t("fields.price")} value={formatMoney(classGroup.price, locale)} />
              {showCut ? (
                <DetailRow
                  label={t("fields.centerShare")}
                  value={
                    classGroup.centerShareType === "FIXED"
                      ? t("fields.centerCutFixed", {
                          amount: formatMoney(classGroup.centerShareValue, locale),
                        })
                      : t("fields.centerCutPercent", {
                          value: formatNumber(classGroup.centerShareValue, locale),
                        })
                  }
                />
              ) : null}
            </DetailCard>

            <DetailCard
              title={t("sessions.title")}
              description={t("sessions.description")}
              contentClassName="gap-0"
            >
              <DetailRow
                label={t("period.title")}
                value={formatDayRange(classGroup.startDate, classGroup.endDate, locale)}
              />
              <DetailRow label={t("sessions.count")} value={formatNumber(sessionCount, locale)} />
              {!classGroup.active ? (
                <p className="pt-3 text-xs text-text-muted">{t("sessions.inactiveHint")}</p>
              ) : null}
            </DetailCard>


          </>
        }
        below={
          <DetailCard title={t("roster.title")} description={t("roster.description")}>
            <TypeAheadSearch
              inputId={ROSTER_SEARCH_INPUT_ID}
              value={query}
              label={t("roster.searchLabel")}
              placeholder={t("roster.searchPlaceholder")}
              submitLabel={t("roster.searchSubmit")}
              search={searchEnrollCandidatesAction.bind(null, classGroup.id)}
            />
            <ResultsRegion className="flex flex-col gap-4">
              <EnrolCandidates classGroupId={classGroup.id} candidates={candidates} query={query} />
              {/* BUG3 (note 7) — nobody by that name or phone: register and enrol them, with what was typed. */}
              {classGroup.active && ctxCan(ctx, "student.manage") ? (
                <div>
                  <AddStudentDialog
                    {...newStudentOptions(grades, educationSystems, { inactive: tCommon("inactive"), none: tCommon("none") })}
                    variant="outline"
                    query={query}
                    searchInputId={ROSTER_SEARCH_INPUT_ID}
                    study={{ gradeId: classGroup.gradeId, educationSystemId: classGroup.educationSystemId }}
                    classGroupId={classGroup.id}
                    draft="new-class-student"
                  />
                </div>
              ) : null}
              <ClassRoster classGroupId={classGroup.id} roster={roster} blocked={blocked} canContact={ctxCan(ctx, "student.manage")} />
            </ResultsRegion>
          </DetailCard>
        }
      />
    </div>
  );
}
