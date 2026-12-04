import { cache } from "react";
import { getLocale, getTranslations } from "next-intl/server";

import { loadMyClasses } from "@/app/[locale]/(student)/student/classes/data";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { studentBookedUpcoming } from "@/lib/db/student-portal";
import { formatDay, formatTimeRange } from "@/lib/format";
import type { JoinClash } from "@/lib/join-summary";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";
import {
  NO_BUSY,
  findStudentClashes,
  type BusyBooking,
  type BusyClass,
  type ClashCandidate,
  type StudentBusy,
} from "@/lib/student-clashes";

/**
 * **The student's own clash check (Y17, D-Y17 item 3).** What every join
 * confirmation on Discover warns about — the student's own enrolments (through
 * `loadMyClasses`, so private classes count) and their confirmed bookings
 * (identity-scoped, like My requests). Read for the signed-in student only;
 * no staff flow imports it, and nothing of it reaches a branch.
 */

/**
 * What the signed-in student is already committed to: their ACTIVE enrolments
 * in running classes (branch and private) and their CONFIRMED single-session
 * bookings still to come. Loaded once per request (`cache`) — every join
 * button on a page reads the same answer. A guest has none.
 */
export const currentStudentBusy = cache(async (): Promise<StudentBusy> => {
  const user = await getCurrentUser();
  if (!user) return NO_BUSY;
  const now = new Date();
  const locale = await getLocale();
  const [classes, booked] = await Promise.all([
    loadMyClasses(user.id, now, locale),
    studentBookedUpcoming(prisma, user.id, now),
  ]);
  const busyClasses: BusyClass[] = classes.map((item) => ({
    kind: "class",
    centerId: item.centerId,
    classGroupId: item.classGroupId,
    label: [item.subjectName, item.gradeName].filter(Boolean).join(" · "),
    place: item.centerName,
    privateClass: item.privateClass,
    teacherName: item.privateClass ? item.teacherName : null,
    slots: item.slots,
    startDate: item.startDate,
    endDate: item.endDate,
  }));
  const bookings: BusyBooking[] = booked
    .filter((entry) => entry.bookingStatus === "CONFIRMED")
    .map((entry) => ({
      kind: "booking",
      centerId: entry.centerId,
      sessionId: entry.session.id,
      classGroupId: entry.session.classGroupId,
      label: sessionDisplayName(locale, entry.session),
      place: entry.centerName,
      date: entry.session.date,
      startTime: entry.session.startTime,
      endTime: entry.session.endTime,
    }));
  return { classes: busyClasses, bookings };
});

/**
 * The worded clashes for one join confirmation — empty when nothing overlaps
 * (or for a guest). Each names the class (or booked session), where it is and
 * when it meets, with a link to leave that class or cancel that booking.
 */
export async function joinClashes(candidate: ClashCandidate): Promise<JoinClash[]> {
  const busy = await currentStudentBusy();
  const clashes = findStudentClashes(busy, candidate);
  if (clashes.length === 0) return [];
  const locale = await getLocale();
  const t = await getTranslations("StudentClasses.clash");
  const weekdays = t.raw("weekdaysPlural") as string[];
  const list = new Intl.ListFormat(locale === "ar" ? "ar" : "en", { type: "conjunction" });
  const untitled = t("untitled");

  return clashes.map((clash): JoinClash => {
    if (clash.kind === "booking") {
      const { item } = clash;
      return {
        text: t("booking", {
          label: item.label || untitled,
          place: item.place,
          when: `${formatDay(item.date, locale)} · ${formatTimeRange(item.startTime, item.endTime, locale)}`,
        }),
        href: `${ROUTES.studentReservations}?tab=bookings`,
        linkLabel: t("cancelLink"),
      };
    }
    const { item, slots } = clash;
    const when = list.format(
      slots.map((slot) => `${weekdays[slot.dayOfWeek]} ${formatTimeRange(slot.startTime, slot.endTime, locale)}`),
    );
    return {
      text: item.privateClass
        ? t("privateClass", { label: item.label || untitled, teacher: item.teacherName ?? "—", when })
        : t("class", { label: item.label || untitled, place: item.place, when }),
      href: ROUTES.studentClass(item.centerId, item.classGroupId),
      linkLabel: t("leaveLink"),
    };
  });
}
