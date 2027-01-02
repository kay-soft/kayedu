import { notFound } from "next/navigation";
import { GraduationCap, Phone } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import {
  BlockList,
  type BlockCandidate,
  type BlockedStudent,
} from "@/app/[locale]/(center)/teachers/[id]/block-list";
import { AddClassDialog } from "@/app/[locale]/(center)/classes/add-class-dialog";
import { TeacherProfileForm } from "@/app/[locale]/(center)/teachers/[id]/teacher-profile-form";
import {
  deleteTeacherAction,
  searchBlockCandidatesAction,
  setTeacherActiveAction,
} from "@/app/[locale]/(center)/teachers/actions";
import { removeTeacherPhotoAction, updateTeacherPhotoAction } from "@/app/[locale]/(center)/teachers/photo-actions";
import { DeleteRecordCard } from "@/components/center/delete-record-card";
import { TeacherDeleteWords } from "@/components/center/leaving-lines";
import { LinkedAccountPanel } from "@/components/center/linked-account";
import { PrivateStudentsSwitch } from "@/components/center/private-students-switch";
import { BLOCK_SEARCH_INPUT_ID } from "@/components/center/search-input-ids";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { DetailCard, DetailLayout } from "@/components/shared/detail-layout";
import { EmptyState } from "@/components/shared/empty-state";
import { DetailRow } from "@/components/shared/field";
import { ImageUploadForm } from "@/components/shared/image-upload-form";
import { PageHeader } from "@/components/shared/page-header";
import { PersonAvatar } from "@/components/shared/person-avatar";
import { Badge } from "@/components/ui/badge";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { catalogLabelWithSelection, systemDefaultsById } from "@/lib/catalog";
import { buildCatalogPicker } from "@/lib/catalog-picker";
import { termOption } from "@/lib/term-options";
import { linkedAccountOf } from "@/lib/db/account-link";
import { prisma } from "@/lib/db/client";
import { teacherWorkbookLine } from "@/lib/db/analytics";
import { privateStudentCount } from "@/lib/db/private-label";
import { bringRight } from "@/lib/db/private-right";
import { teacherRatingAverage } from "@/lib/db/ratings";
import { scoped, scopedIgnoringVisibilityWindow } from "@/lib/db/scoped";
import { teacherDeleteBlockers } from "@/lib/db/students";
import { formatDayRange, formatMoney, formatNumber, formatRating } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { formatPhone } from "@/lib/phone";
import { mediaUploadsEnabled } from "@/lib/media";
import { ROUTES } from "@/lib/routes";
import { openToTeacherRequests } from "@/lib/teacher-requests";
import { centreTimeZone, dateKey, monthRangeUtc, todayInTimezone } from "@/lib/scheduling";
import { WorkbookPositionBadge } from "@/components/shared/workbook-position";
import { MAX_PHOTO_BYTES, teacherPhotoSrc } from "@/lib/storage-paths";
import { ResultsRegion } from "@/components/shared/results-region";
import { localDisplayName, localPersonName } from "@/lib/person-name";
import { sessionLabelParts } from "@/lib/session-label";
import { teacherDefaultSubject } from "@/lib/teacher-subject";
import { teacherIsHeld } from "@/lib/validation/student-leaving";

const MAX_BLOCK_CANDIDATES = 8;

/**
 * One teacher at this center (spec §4.1 item 2): their record, the classes they
 * carry, and their student block-list.
 *
 * R10b layout (docs/04 §5 "Detail page"): a header with the teacher's first
 * letter, phone and active state; a main column of the record (including the
 * trusted-teacher setting) and the classes they teach; a side column of the
 * rating (average only) and the block list; the danger zone set apart at the
 * foot.
 *
 * The id in the URL is a **membership** id and is resolved through the scoped
 * helper, so a teacher id from another center resolves to "not found" rather
 * than to a row (docs/02 §5).
 *
 * Z6 (D-Z06 item 7): with `workbook.view`, a small **Workbooks** card —
 * this month's copies sold, what the teacher earned and was paid for
 * workbooks (from the month's start, or the data window's floor if later),
 * and what is owed now (a balance). Shown only for a teacher with a
 * workbook here; a deleted workbook keeps counting.
 *
 * AA5 (T4): with `class.manage`, the Classes card's **Add class** opens the
 * Classes page's own dialog with this teacher chosen and not changeable (an
 * active teacher only — a deactivated one takes no new class).
 */
export default async function TeacherDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "teacher.manage");

  const { id } = await params;
  const { q } = await searchParams;
  const query = (q ?? "").trim();

  const db = scoped(ctx);
  const teacher = await db.teachers.findById(id);
  if (!teacher) notFound();

  const t = await getTranslations("Teachers");
  const tCommon = await getTranslations("Settings.common");
  const tToasts = await getTranslations("Toasts");
  const locale = await getLocale();

  // Security fix 16 (M12, docs/00-master-product-spec.md §5 "Teacher detail
  // leak"): this page must never reveal which other centres this teacher
  // works at, so nothing here queries across centres — everything below is
  // scoped to this center alone.
  const timeZone = centreTimeZone(ctx.settings);
  const month = monthRangeUtc(todayInTimezone(timeZone));
  // Rule 9: never before the data window's floor (a calendar day of this branch).
  const floorDay = db.visibilityFloor ? new Date(`${dateKey(db.visibilityFloor)}T00:00:00.000Z`) : null;
  const workbookFrom = floorDay && floorDay > month.start ? floorDay : month.start;
  const canAddClass = ctxCan(ctx, "class.manage") && teacher.active;
  const [classes, blocks, rating, workbooks, dialogLists, subjects, bring, privateCount, holds] = await Promise.all([
    db.classGroups.list({ teacherId: teacher.userId }),
    db.studentBlocks.list({ scope: "TEACHER", refId: teacher.userId }),
    // M17, spec §5 "Teacher ratings": platform-wide by the teacher's global
    // id, average-only — the same shape the teacher's own dashboard and
    // Discover cards read, never a centre-privileged view of the count.
    teacherRatingAverage(prisma, teacher.userId),
    ctxCan(ctx, "workbook.view")
      ? teacherWorkbookLine(prisma, ctx.center.id, teacher.userId, { from: workbookFrom, to: month.end }, timeZone)
      : Promise.resolve(null),
    // What the New class dialog offers — read only for who can open it.
    canAddClass
      ? Promise.all([
          db.educationSystems.list(),
          db.grades.list(),
          db.rooms.list(),
          db.roomLinks.list(),
          db.terms.listActive(),
        ])
      : Promise.resolve(null),
    // BUG3 (note 16): Default subject on the form, and the dialog's subjects.
    db.subjects.list(),
    // ADD6: may they bring private students here, and how many are theirs.
    bringRight(prisma, { centerId: ctx.center.id, teacherUserId: teacher.userId }),
    privateStudentCount(prisma, ctx.center.id, teacher.userId),
    // UP2 (D-UP2-3): the same count the delete asks, all of it, older than the window too.
    ctxCan(ctx, "teacher.delete") ? teacherDeleteBlockers(scopedIgnoringVisibilityWindow(ctx, "integrity"), teacher.userId) : null,
  ]);
  const classDialog = dialogLists && {
    systems: dialogLists[0], grades: dialogLists[1], subjects, rooms: dialogLists[2], roomLinks: dialogLists[3], terms: dialogLists[4],
  };
  const accountSubject = teacher.user.defaultSubjectId ? subjects.find((row) => row.id === teacher.user.defaultSubjectId) : undefined;

  // A block stores the student's *User* id; the name shown is this center's
  // student record for that person, never another center's.
  const blockedUserIds = blocks.map((block) => block.blockedUserId);
  const blockedProfiles =
    blockedUserIds.length > 0
      ? await db.students.list({ userId: { in: blockedUserIds } })
      : [];
  const profileByUserId = new Map(
    blockedProfiles.map((profile) => [profile.userId, profile]),
  );

  const blocked: BlockedStudent[] = blocks.map((block) => {
    const profile = profileByUserId.get(block.blockedUserId);
    return {
      blockId: block.id,
      studentProfileId: profile?.id ?? null,
      name: profile
        ? localDisplayName(profile, profile.user, locale)
        : t("blocks.unknownStudent"),
      studentCode: profile?.studentCode ?? null,
      reason: block.reason,
    };
  });

  const candidates: BlockCandidate[] =
    query.length > 0
      ? (
          await db.students.search({
            query,
            where: {
              active: true,
              ...(blockedUserIds.length > 0
                ? { NOT: { userId: { in: blockedUserIds } } }
                : {}),
            },
            take: MAX_BLOCK_CANDIDATES,
          })
        ).map((profile) => ({
          studentProfileId: profile.id,
          name: localDisplayName(profile, profile.user, locale),
          studentCode: profile.studentCode,
        }))
      : [];

  const personName = localDisplayName(teacher, teacher.user, locale);
  const photoSrc = teacherPhotoSrc(ctx.center.id, teacher.userId, teacher.photoKey);
  const canBlock = ctxCan(ctx, "student.block");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={personName}
        description={t("detailSubtitle")}
        back={{ href: ROUTES.centerTeachers, label: t("backToList") }}
        leading={<PersonAvatar name={personName} photoUrl={photoSrc} />}
        meta={
          <>
            <Badge variant={teacher.active ? "success" : "neutral"}>
              {teacher.active ? tCommon("active") : tCommon("inactive")}
            </Badge>
            {teacher.phone ? (
              <span className="inline-flex items-center gap-1.5">
                <Phone className="size-4 text-text-muted" aria-hidden />
                <span dir="ltr">{formatPhone(teacher.phone)}</span>
              </span>
            ) : null}
          </>
        }
      />

      <DetailLayout
        main={
          <>
            <DetailCard title={t("profileTitle")} description={t("profileDescription")}>
              <TeacherProfileForm
                membershipId={teacher.id}
                name={localPersonName(teacher, teacher.user)}
                contact={{
                  email: teacher.email ?? "",
                  phone: teacher.phone ?? "",
                  altPhone: teacher.altPhone ?? "",
                }}
                defaultSubject={{
                  id: teacher.defaultSubjectId ?? "",
                  // One this branch or the platform switched off stays while it is the teacher's.
                  options: subjects
                    .filter((row) => (row.active && row.catalogActive) || row.id === teacher.defaultSubjectId)
                    .map((row) => ({ value: row.id, label: row.active && row.catalogActive ? row.name : `${row.name} · ${tCommon("inactive")}` })),
                  fromAccount: accountSubject?.name ?? null,
                }}
                isTrustedTeacher={teacher.isTrustedTeacher}
                openToRequests={openToTeacherRequests(ctx.settings)}
              />
            </DetailCard>

            <DetailCard
              title={t("classesTitle")}
              description={t("classesDescription")}
              action={
                classDialog ? (
                  <AddClassDialog
                    lockedTeacher={{ userId: teacher.userId, name: personName }}
                    teachers={[{ value: teacher.userId, label: personName, phone: teacher.phone, defaultSubjectId: teacherDefaultSubject(teacher) }]}
                    catalog={buildCatalogPicker(classDialog, (name) => `${name} · ${tCommon("inactive")}`)}
                    systemDefaults={systemDefaultsById(classDialog.systems)}
                    rooms={classDialog.rooms.map(({ id, name, capacity, active }) => ({ id, name, capacity, active }))}
                    roomLinks={classDialog.roomLinks}
                    terms={classDialog.terms.map((term) => termOption(term, todayInTimezone(timeZone)))}
                    noneLabel={tCommon("none")}
                    defaults={{
                      lateThresholdMinutes: ctx.settings?.defaultLateThreshold ?? 10,
                      openToRequests: openToTeacherRequests(ctx.settings),
                    }}
                  />
                ) : undefined
              }
            >
              {classes.length === 0 ? (
                <EmptyState
                  compact
                  icon={<GraduationCap />}
                  title={t("classesEmpty")}
                  description={t("classesEmptyHint")}
                />
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {classes.map((classGroup) => (
                    <li
                      key={classGroup.id}
                      className="flex flex-col gap-1 rounded-xl border border-border p-3"
                    >
                      <Link
                        href={ROUTES.centerClass(classGroup.id)}
                        className="text-sm font-medium text-brand hover:underline"
                      >
                        {classGroup.subject ? catalogLabelWithSelection(locale, classGroup.subject) : tCommon("none")}
                      </Link>
                      <span className="text-xs text-text-muted">
                        {[sessionLabelParts(locale, { classGroup }).gradeName, classGroup.room?.name]
                          .filter(Boolean)
                          .join(" · ") || tCommon("none")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </DetailCard>
          </>
        }
        side={
          <>
            <DetailCard title={t("photo.title")} description={t("photo.description")}>
              <ImageUploadForm
                kind="teacherPhoto"
                enabled={mediaUploadsEnabled()}
                hasImage={Boolean(teacher.photoKey)}
                uploadAction={updateTeacherPhotoAction}
                removeAction={removeTeacherPhotoAction}
                fields={{ membershipId: teacher.id }}
                fieldName="photo"
                maxBytes={MAX_PHOTO_BYTES}
                maxEdge={1024}
              />
            </DetailCard>

            <DetailCard
              title={t("identityTitle")}
              description={t("identityDescription")}
              contentClassName="gap-0"
            >
              {/* Z13 (D-Z13 decision 4): the login this record belongs to, with
                  Unlink / Link to an account (teacher.manage, the page's own). */}
              <LinkedAccountPanel
                relation="teacher"
                recordId={teacher.id}
                account={linkedAccountOf(teacher)}
                canManage
              />
              <DetailRow
                label={t("rating.title")}
                value={rating.average !== null ? formatRating(rating.average, locale) : t("rating.none")}
              />
            </DetailCard>

            {teacher.active || privateCount > 0 ? (
              <DetailCard title={t("privateStudents.title")} description={t("privateStudents.description")}>
                <p className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
                  <Badge variant={bring.state === "on" ? "success" : bring.state === "hold" ? "warning" : "neutral"}>{t(`privateStudents.state.${bring.state}`)}</Badge>
                  <span>{t("privateStudents.count", { count: privateCount })}</span>
                </p>
                {bring.state === "hold" ? <p className="text-sm text-text-secondary">{t("privateStudents.holdNote")}</p> : null}
                {bring.state !== "off" || (teacher.active && bring.premium) ? (
                  <PrivateStudentsSwitch membershipId={teacher.id} on={bring.state !== "off"} name={personName} />
                ) : teacher.active ? (
                  <p className="text-sm text-text-secondary">{t("privateStudents.needsPremium")}</p>
                ) : null}
              </DetailCard>
            ) : null}

            {workbooks?.any ? (
              <DetailCard
                title={t("workbooks.title")}
                description={t("workbooks.period", { range: formatDayRange(workbookFrom, month.end, locale) })}
                contentClassName="gap-0"
              >
                {/* Z7 (D-Z07 item 7): workbook copies and codes, each on its own row. */}
                <DetailRow label={t("workbooks.copies")} value={formatNumber(workbooks.copies - workbooks.codes, locale)} />
                <DetailRow label={t("workbooks.codes")} value={formatNumber(workbooks.codes, locale)} />
                <DetailRow label={t("workbooks.earned")} value={formatMoney(workbooks.earned, locale)} />
                <DetailRow label={t("workbooks.paid")} value={formatMoney(workbooks.paid, locale)} />
                <DetailRow label={t("workbooks.owedNow")}>
                  <WorkbookPositionBadge position={workbooks.owed} />
                </DetailRow>
                <Link
                  href={`${ROUTES.centerWorkbooks}?teacher=${encodeURIComponent(teacher.userId)}`}
                  className="mt-2 inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-brand focus-ring hover:underline md:min-h-0"
                >
                  {t("workbooks.open")}
                </Link>
                <Link
                  href={`${ROUTES.centerCodes}?teacher=${encodeURIComponent(teacher.userId)}`}
                  className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-brand focus-ring hover:underline md:min-h-0"
                >
                  {t("workbooks.openCodes")}
                </Link>
              </DetailCard>
            ) : null}

            <DetailCard title={t("blocks.title")} description={t("blocks.description")}>
              {canBlock ? (
                <TypeAheadSearch
                  inputId={BLOCK_SEARCH_INPUT_ID}
                  value={query}
                  label={t("blocks.searchLabel")}
                  placeholder={t("blocks.searchPlaceholder")}
                  submitLabel={t("blocks.searchSubmit")}
                  search={searchBlockCandidatesAction.bind(null, teacher.id)}
                />
              ) : null}

              <ResultsRegion>
                <BlockList
                  teacherUserId={teacher.userId}
                  blocked={blocked}
                  candidates={canBlock ? candidates : []}
                  query={canBlock ? query : ""}
                />
              </ResultsRegion>
            </DetailCard>
          </>
        }
        below={
          ctxCan(ctx, "teacher.delete") && holds ? (
            <DeleteRecordCard
              offer={!teacherIsHeld(holds) ? "delete" : teacher.active ? "deactivate" : "none"}
              deleteAction={deleteTeacherAction}
              deactivateAction={setTeacherActiveAction}
              idField="membershipId"
              recordId={teacher.id}
              title={t("danger.title")}
              deactivatedToast={tToasts("teacherDeactivated")}
            >
              <TeacherDeleteWords name={personName} held={teacherIsHeld(holds) ? holds : null} active={teacher.active} />
            </DeleteRecordCard>
          ) : null
        }
      />
    </div>
  );
}
