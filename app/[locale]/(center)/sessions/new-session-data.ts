import { getTranslations } from "next-intl/server";

import type { NewSessionClassOption, NewSessionProps } from "@/app/[locale]/(center)/sessions/new-session-dialog";
import type { TeacherOption } from "@/components/center/teacher-picker";
import type { TenantContext } from "@/lib/auth/tenant";
import { systemDefaultsById } from "@/lib/catalog";
import { buildCatalogPicker } from "@/lib/catalog-picker";
import { scoped } from "@/lib/db/scoped";
import { DEFAULT_CENTER_VISIBILITY_DAYS } from "@/lib/db/visibility";
import { localDisplayName, localPersonName, otherLanguageName } from "@/lib/person-name";
import { centreTimeZone, dateKey, earliestBackdate, todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";
import { teacherDefaultSubject } from "@/lib/teacher-subject";

/**
 * What the New session dialog needs, for the two pages that open it (Sessions
 * and, since BUG10, Schedule): one builder, so both offer the same classes,
 * rooms, teachers, catalog, defaults and dates. Loaded only for who may create a
 * session; `createSessionAction` checks that again.
 */

type Db = ReturnType<typeof scoped>;

/** The dialog's own reads: a page sends them out with its other reads, not after them. */
export async function loadNewSession(db: Db) {
  const [classes, rooms, roomLinks] = await Promise.all([db.classGroups.listForNewSession(), db.rooms.list(), db.roomLinks.list()]);
  return { classes, rooms, roomLinks };
}

/** The branch's teachers as the Schedule's pickers list them: without their phones (the Sessions page has its own, D-UI2-5). */
export function teacherOptionsFrom(teachers: Awaited<ReturnType<Db["teachers"]["list"]>>, locale: string): TeacherOption[] {
  return teachers.map((teacher) => ({
    value: teacher.userId,
    label: localDisplayName(teacher, teacher.user, locale),
    altLabel: otherLanguageName(localPersonName(teacher, teacher.user), locale),
    phone: null,
    defaultSubjectId: teacherDefaultSubject(teacher),
  }));
}

export async function newSessionProps(
  ctx: TenantContext,
  input: Awaited<ReturnType<typeof loadNewSession>> & {
    teachers: TeacherOption[];
    systems: Awaited<ReturnType<Db["educationSystems"]["list"]>>;
    grades: Awaited<ReturnType<Db["grades"]["list"]>>;
    subjects: Awaited<ReturnType<Db["subjects"]["list"]>>;
    now: Date;
  },
): Promise<NewSessionProps> {
  const [t, tCommon] = await Promise.all([getTranslations("Sessions"), getTranslations("Settings.common")]);
  const { locale } = ctx;
  const today = todayInTimezone(centreTimeZone(ctx.settings), input.now);
  const { systems, grades, subjects } = input;
  return {
    classes: input.classes.map((classGroup): NewSessionClassOption => {
      const label = sessionDisplayName(locale, { classGroup });
      return {
        id: classGroup.id,
        label: label === "—" ? t("columns.untitled") : label,
        teacherId: classGroup.teacherId,
        roomId: classGroup.roomId ?? "",
        extraRoomIds: classGroup.roomId ? classGroup.extraRooms.map((extra) => extra.roomId) : [],
        slots: classGroup.schedules,
      };
    }),
    teachers: input.teachers,
    catalog: buildCatalogPicker({ systems, grades, subjects }, (name) => `${name} · ${tCommon("inactive")}`),
    systemDefaults: systemDefaultsById(systems),
    rooms: input.rooms.map((room) => ({ id: room.id, name: room.name, capacity: room.capacity, active: room.active })),
    roomLinks: input.roomLinks,
    todayIso: dateKey(today),
    earliestIso: dateKey(earliestBackdate(today, ctx.settings?.centerDataVisibilityDays ?? DEFAULT_CENTER_VISIBILITY_DAYS)),
    noneLabel: tCommon("none"),
  };
}
