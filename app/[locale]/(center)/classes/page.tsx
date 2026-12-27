import { getLocale, getTranslations } from "next-intl/server";
import { BookOpen, SearchX } from "lucide-react";

import { AddClassDialog } from "@/app/[locale]/(center)/classes/add-class-dialog";
import { CopyToTermDialog } from "@/app/[locale]/(center)/classes/copy-to-term-dialog";
import {
  ClassRow,
  type ClassRowData,
} from "@/app/[locale]/(center)/classes/class-row";
import { ClassFilters } from "@/app/[locale]/(center)/classes/class-filters";
import { HolidaysDialog } from "@/app/[locale]/(center)/classes/holidays-dialog";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { Pagination } from "@/components/center/pagination";
import { BottomActionBar } from "@/components/shared/bottom-action-bar";
import { HeaderActions, PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { termOption } from "@/lib/term-options";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { classSessionCounts } from "@/lib/db/class-sessions";
import { classListWhere } from "@/lib/db/classes";
import { prisma } from "@/lib/db/client";
import { classRoomSetFrom } from "@/lib/db/room-sets";
import { scoped } from "@/lib/db/scoped";
import { formatDayRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { openToTeacherRequests } from "@/lib/teacher-requests";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";
import { catalogLabelWithSelection, systemDefaultsById } from "@/lib/catalog";
import { buildCatalogFilter, buildCatalogPicker } from "@/lib/catalog-picker";
import { ResultsRegion } from "@/components/shared/results-region";
import { localDisplayName, localPersonName, otherLanguageName } from "@/lib/person-name";
import { teacherDefaultSubject } from "@/lib/teacher-subject";

/**
 * Classes (spec §4.1 item 3) — a filterable dashboard first, exactly like
 * Teachers/Students. "Add class" opens a dialog; the class detail page owns
 * its schedule (docs/04 §9) and its roster. Each row shows the class's period
 * and how many sessions it has (R4 — they exist for the whole period, there
 * is no generator to run). The holiday calendar lives here, behind the
 * header's "Holidays" button, because it applies to every class at once
 * (docs/02 §11; Y6 — the one place holidays are managed).
 */
export default async function ClassesPage({
  searchParams,
}: {
  searchParams: Promise<{
    teacherId?: string;
    subjectId?: string;
    gradeId?: string;
    educationSystemId?: string;
    page?: string;
  }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "class.manage");

  const { teacherId, subjectId, gradeId, educationSystemId, page: pageParam } = await searchParams;
  const page = parsePageParam(pageParam);
  const pageSize = DEFAULT_PAGE_SIZE;

  const db = scoped(ctx);
  const today = todayInTimezone(centreTimeZone(ctx.settings));
  const locale = await getLocale();
  const t = await getTranslations("Classes");
  const tCommon = await getTranslations("Settings.common");

  const where = classListWhere({
    teacherId: teacherId || null,
    subjectId: subjectId || null,
    gradeId: gradeId || null,
    educationSystemId: educationSystemId || null,
  });

  const [classes, total, teachers, subjects, grades, educationSystems, rooms, roomLinks, holidays, allTerms] =
    await Promise.all([
      db.classGroups.search({
        where,
        take: pageSize,
        skip: (page - 1) * pageSize,
      }),
      db.classGroups.count(where),
      db.teachers.list({ active: true }),
      db.subjects.list(),
      db.grades.list(),
      db.educationSystems.list(),
      db.rooms.list(),
      db.roomLinks.list(),
      db.holidays.list(),
      db.terms.list(),
    ]);
  const terms = allTerms.filter((term) => term.active);
  const sessionCounts = await classSessionCounts(
    prisma,
    ctx.center.id,
    classes.map((classGroup) => classGroup.id),
  );

  const teacherByUserId = new Map(
    teachers.map((teacher) => [
      teacher.userId,
      localDisplayName(teacher, teacher.user, locale),
    ]),
  );

  const rows: ClassRowData[] = classes.map((classGroup) => {
    const roomSet = classRoomSetFrom(classGroup);
    return {
      classGroupId: classGroup.id,
      teacherName: teacherByUserId.get(classGroup.teacherId) ?? tCommon("none"),
      subjectName: classGroup.subject ? catalogLabelWithSelection(locale, classGroup.subject) : null,
      gradeName: classGroup.grade ? catalogLabelWithSelection(locale, classGroup.grade) : null,
      systemName: catalogLabelWithSelection(locale, classGroup.educationSystem),
      roomName: roomSet.rooms.map((room) => room.name).join(" + ") || null,
      price: classGroup.price,
      seats: roomSet.capacity,
      enrolledCount: classGroup._count.enrollments,
      scheduleCount: classGroup._count.schedules,
      period: formatDayRange(classGroup.startDate, classGroup.endDate, locale),
      sessionCount: sessionCounts.get(classGroup.id) ?? 0,
      active: classGroup.active,
    };
  });

  const teacherOptions = teachers.map((teacher) => ({
    value: teacher.userId,
    label: localDisplayName(teacher, teacher.user, locale),
    altLabel: otherLanguageName(localPersonName(teacher, teacher.user), locale),
    // The centre's own phone for them (docs/01 §6) — what the picker searches.
    phone: teacher.phone,
    defaultSubjectId: teacherDefaultSubject(teacher),
  }));
  // The list filter keeps every entry (an existing class may use one the
  // platform has since deactivated); the New class dialog offers only the
  // entries still on offer (R8), a subject only where this branch teaches it (AA4).
  const inactiveLabel = (name: string) => `${name} · ${tCommon("inactive")}`;
  const filterCatalog = buildCatalogFilter({ systems: educationSystems, grades, subjects }, inactiveLabel);
  const pickerCatalog = buildCatalogPicker({ systems: educationSystems, grades, subjects }, inactiveLabel);
  const roomOptions = rooms.map((room) => ({
    id: room.id,
    name: room.name,
    capacity: room.capacity,
    active: room.active,
  }));

  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (teacherId) params.set("teacherId", teacherId);
    if (subjectId) params.set("subjectId", subjectId);
    if (gradeId) params.set("gradeId", gradeId);
    if (educationSystemId) params.set("educationSystemId", educationSystemId);
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `${ROUTES.centerClasses}?${qs}` : ROUTES.centerClasses;
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle", { count: total })}
        action={
          <HeaderActions>
          <HolidaysDialog
            holidays={holidays.map((holiday) => ({
              id: holiday.id,
              date: dateKey(holiday.date),
              name: holiday.name,
            }))}
            todayIso={dateKey(today)}
          />
          {/* AA5 (T13): the classes that go on next term, made again there with their students. */}
          <CopyToTermDialog
            teachers={teacherOptions}
            catalog={filterCatalog}
            allTerms={allTerms.map((term) => ({ value: term.id, label: term.name }))}
            targetTerms={terms.filter((term) => term.endDate >= today).map((term) => termOption(term, today))}
            todayIso={dateKey(today)}
          />
          {/* Z17 (D-Z17): the page's one main action — at the thumb on a phone. */}
          <BottomActionBar>
          <AddClassDialog
            teachers={teacherOptions}
            catalog={pickerCatalog}
            systemDefaults={systemDefaultsById(educationSystems)}
            rooms={roomOptions}
            roomLinks={roomLinks}
            terms={terms.map((term) => termOption(term, today))}
            noneLabel={tCommon("none")}
            defaults={{
              lateThresholdMinutes: ctx.settings?.defaultLateThreshold ?? 10,
              openToRequests: openToTeacherRequests(ctx.settings),
            }}
          />
          </BottomActionBar>
          </HeaderActions>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>{t("listTitle")}</CardTitle>
          <CardDescription>{t("listDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ClassFilters
            teacherId={teacherId ?? ""}
            subjectId={subjectId ?? ""}
            gradeId={gradeId ?? ""}
            educationSystemId={educationSystemId ?? ""}
            teachers={teacherOptions}
            catalog={filterCatalog}
            allLabel={t("filters.all")}
            resetHref={ROUTES.centerClasses}
          />

          <ResultsRegion className="flex flex-col gap-4">
            {rows.length === 0 ? (
              teacherId || subjectId || gradeId || educationSystemId ? (
                <EmptyState
                  icon={<SearchX />}
                  tone="warning"
                  title={t("noMatches")}
                  description={t("noMatchesHint")}
                  action={
                    <LinkButton href={ROUTES.centerClasses} size="sm" soft>
                      {t("clearFilters")}
                    </LinkButton>
                  }
                />
              ) : (
                <EmptyState
                  icon={<BookOpen />}
                  title={t("empty")}
                  description={t("emptyHint")}
                />
              )
            ) : (
              <ListTable>
                <ListHeader>
                  <span className="min-w-0 flex-[2]">{t("columns.subject")}</span>
                  <span className="min-w-0 flex-1">{t("columns.teacher")}</span>
                  <span className="min-w-0 flex-1">{t("columns.room")}</span>
                  <span className="w-24 shrink-0 text-end">{t("columns.price")}</span>
                  <span className="w-20 shrink-0 text-end">{t("columns.enrolled")}</span>
                  <span className="w-24 shrink-0">{tCommon("status")}</span>
                  <span className="w-32 shrink-0 text-end">
                    {tCommon("actions")}
                  </span>
                </ListHeader>

                {rows.map((classGroup) => (
                  <ClassRow
                    key={classGroup.classGroupId}
                    classGroup={classGroup}
                    canManage={ctxCan(ctx, "class.manage")}
                  />
                ))}
              </ListTable>
            )}

            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              buildHref={buildHref}
            />
          </ResultsRegion>
        </CardContent>
      </Card>

    </div>
  );
}
