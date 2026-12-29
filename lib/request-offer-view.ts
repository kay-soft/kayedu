import type { Prisma } from "@prisma/client";
import { getLocale, getTranslations } from "next-intl/server";

import { CATALOG_OVERRIDE_SELECT, catalogLabelWithSelection } from "@/lib/catalog";
import { prisma } from "@/lib/db/client";
import { scopedWhere } from "@/lib/db/tenant-scope";
import { formatDateTime, formatDay, formatDayRange, formatMoney, formatNumber, formatPercent, formatTimeRange } from "@/lib/format";
import { centerCutError, splitShare } from "@/lib/money";
import { readRequestOffer, type OfferRevision, type RequestChangeField, type RequestOffer } from "@/lib/request-offers";
import { centreTimeZone } from "@/lib/scheduling";
import {
  readClassRequest,
  readRescheduleRequest,
  readSessionRequest,
  type ClassRequestDetails,
  type RequestCut,
  type SessionRequestDetails,
} from "@/lib/teacher-requests";

/**
 * AA14 (U4) — "You asked / The branch offers": a request the branch changed, as
 * ready-to-draw lines for the teacher who answers it and the branch that waits
 * for them. One place, so both read the same comparison. The branch's version is
 * split here, on the server, through `lib/money.ts` (rule 3). Nothing about who
 * at the branch wrote it, or which clashes it accepted, leaves this file.
 */

export type OfferRow = {
  field: RequestChangeField;
  asked: string;
  offered: string;
  changed: boolean;
};

export type OfferView = {
  id: string;
  rows: OfferRow[];
  /** What one student pays, and who takes what of it; null for a move (the session keeps its price). */
  money: { price: string; branch: string; teacher: string } | null;
  /** The last moment to answer, on the branch's clock. */
  deadline: string;
};

type OfferRequest = {
  id: string;
  type: string;
  payload: Prisma.JsonValue;
  counterPayload: Prisma.JsonValue;
  confirmBy: Date | null;
};

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
const isDay = (key: string | null): key is string => key !== null && /^\d{4}-\d{2}-\d{2}$/.test(key);

/** The offers among one branch's requests, by request id. Every read is that branch's own (rule 1). */
export async function offerViews(centerId: string, requests: readonly OfferRequest[]): Promise<Map<string, OfferView>> {
  const open = requests.flatMap((request) => {
    const offer = readRequestOffer(request.counterPayload);
    return offer && request.confirmBy ? [{ ...request, offer, confirmBy: request.confirmBy }] : [];
  });
  if (open.length === 0) return new Map();

  const [t, dayNames, locale] = await Promise.all([
    getTranslations("RequestOffers"),
    getTranslations("Classes").then((classes) => classes.raw("dayNames") as string[]),
    getLocale(),
  ]);

  // The two versions of each request name catalog entries, a class or a session, and rooms.
  const subjectIds = new Set<string>();
  const gradeIds = new Set<string>();
  const systemIds = new Set<string>();
  const classIds = new Set<string>();
  const sessionIds = new Set<string>();
  for (const request of open) {
    if (request.type === "RESCHEDULE_SESSION") {
      sessionIds.add(readRescheduleRequest(request.payload).sessionId);
      continue;
    }
    for (const payload of [request.payload, request.counterPayload]) {
      const details = request.type === "NEW_CLASS" ? readClassRequest(payload) : readSessionRequest(payload);
      if (details.subjectId) subjectIds.add(details.subjectId);
      if (details.gradeId) gradeIds.add(details.gradeId);
      if (details.educationSystemId) systemIds.add(details.educationSystemId);
      if ("classGroupId" in details && details.classGroupId) classIds.add(details.classGroupId);
    }
  }
  const catalog = {
    id: true,
    nameAr: true,
    nameEn: true,
    selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
  } as const;
  const setOfRooms = { roomId: true, extraRooms: { select: { roomId: true } } } as const;
  const [subjects, grades, systems, classes, sessions, rooms, settings] = await Promise.all([
    prisma.catalogSubject.findMany({ where: { id: { in: [...subjectIds] } }, select: catalog }),
    prisma.catalogGrade.findMany({ where: { id: { in: [...gradeIds] } }, select: catalog }),
    prisma.catalogEducationSystem.findMany({ where: { id: { in: [...systemIds] } }, select: catalog }),
    prisma.classGroup.findMany({
      where: scopedWhere(centerId, { id: { in: [...classIds] } }),
      select: { id: true, price: true, centerShareType: true, centerShareValue: true, ...setOfRooms },
    }),
    prisma.session.findMany({ where: scopedWhere(centerId, { id: { in: [...sessionIds] } }), select: { id: true, ...setOfRooms } }),
    prisma.room.findMany({ where: scopedWhere(centerId), select: { id: true, name: true } }),
    prisma.centerSettings.findFirst({ where: scopedWhere(centerId), select: { timezone: true } }),
  ]);
  const names = new Map([...subjects, ...grades, ...systems].map((row) => [row.id, catalogLabelWithSelection(locale, row)]));
  const roomNames = new Map(rooms.map((room) => [room.id, room.name]));
  const classById = new Map(classes.map((row) => [row.id, row]));
  const sessionById = new Map(sessions.map((row) => [row.id, row]));
  const timeZone = centreTimeZone(settings);

  const none = t("none");
  const named = (id: string | null) => (id ? (names.get(id) ?? none) : none);
  const money = (piastres: number | null) => (piastres === null ? none : formatMoney(piastres, locale));
  const roomSet = (ids: readonly (string | null)[]) => ids.flatMap((id) => (id ? [roomNames.get(id) ?? none] : [])).join(" + ") || none;
  const wish = (asked: { preferredRoomId?: string | null; preferredExtraRoomIds?: string[] }, own?: { roomId: string | null; extraRooms: { roomId: string }[] }) =>
    asked.preferredRoomId
      ? roomSet([asked.preferredRoomId, ...(asked.preferredExtraRoomIds ?? [])])
      : own?.roomId
        ? roomSet([own.roomId, ...own.extraRooms.map((extra) => extra.roomId)])
        : t("noPreference");
  const cutText = (cut: RequestCut | null) =>
    cut === null
      ? t("branchSets")
      : cut.type === "FIXED"
        ? t("cutFixed", { amount: money(cut.value) })
        : t("cutPercent", { percent: formatPercent(cut.value, locale) });
  const split = (price: number | null, cut: RequestCut | null): OfferView["money"] => {
    if (price === null || !cut || centerCutError(price, cut.type, cut.value) !== null) return null;
    const { centerShare, teacherShare } = splitShare(price, cut.type, cut.value);
    return { price: money(price), branch: money(centerShare), teacher: money(teacherShare) };
  };
  const date = (key: string) => (isDay(key) ? formatDay(day(key), locale) : none);
  const time = (slot: { startTime: string; endTime: string }) => formatTimeRange(slot.startTime, slot.endTime, locale);
  const seats = (value: number | null) => (value === null ? t("noLimit") : formatNumber(value, locale));
  const kindText = (details: SessionRequestDetails) => t(`kind.${details.kind}`);
  const offeredKind = (details: SessionRequestDetails, revision: OfferRevision | null) =>
    revision === null
      ? kindText(details)
      : [
          kindText(details),
          t(`booking.${revision.bookingMode}`),
          revision.seatLimit !== null ? t("revisionSeats", { count: revision.seatLimit }) : null,
        ]
          .filter(Boolean)
          .join(" · ");

  type Line = [field: RequestChangeField, asked: string, offered: string] | null;

  function catalogLines(asked: ClassRequestDetails | SessionRequestDetails, offered: ClassRequestDetails | SessionRequestDetails): Line[] {
    const line = (field: RequestChangeField, from: string | null, to: string | null): Line =>
      from === null && to === null ? null : [field, named(from), named(to)];
    return [
      line("educationSystem", asked.educationSystemId, offered.educationSystemId),
      line("grade", asked.gradeId, offered.gradeId),
      line("subject", asked.subjectId, offered.subjectId),
    ];
  }

  function classLines(request: OfferRequest, offer: RequestOffer): { lines: Line[]; money: OfferView["money"] } {
    const asked = readClassRequest(request.payload);
    const offered = readClassRequest(request.counterPayload);
    const weekly = (details: ClassRequestDetails) =>
      details.slots.map((slot) => `${dayNames[slot.dayOfWeek]} ${time(slot)}`).join(" · ") || none;
    const period = (details: ClassRequestDetails) =>
      isDay(details.startDate) && isDay(details.endDate) ? formatDayRange(day(details.startDate), day(details.endDate), locale) : none;
    const booking = (details: ClassRequestDetails) => (details.sessionBookingMode ? t(`booking.${details.sessionBookingMode}`) : none);
    return {
      lines: [
        ...catalogLines(asked, offered),
        ["slots", weekly(asked), weekly(offered)],
        ["period", period(asked), period(offered)],
        ["rooms", wish(asked), roomSet([offer.roomId, ...offer.extraRoomIds])],
        ["price", money(asked.proposedPrice), money(offered.proposedPrice)],
        ["cut", cutText(asked.shownCut ?? null), cutText(offer.cut)],
        offer.overCapacityEnabled ? ["maxStudents", t("roomSeats"), seats(offer.maxStudents)] : null,
        ["bookingMode", booking(asked), booking(offered)],
      ],
      money: split(offered.proposedPrice, offer.cut),
    };
  }

  function sessionLines(request: OfferRequest, offer: RequestOffer): { lines: Line[]; money: OfferView["money"] } {
    const asked = readSessionRequest(request.payload);
    const offered = readSessionRequest(request.counterPayload);
    const ofClass = asked.classGroupId ? classById.get(asked.classGroupId) : undefined;
    const price = ofClass ? (offer.classRevisionPrice ?? ofClass.price) : offered.proposedPrice;
    const classCut = ofClass ? { type: ofClass.centerShareType, value: ofClass.centerShareValue } : null;
    const cut = classCut ? (offer.classRevisionCut ?? classCut) : offer.cut;
    return {
      lines: [
        ...(asked.classGroupId ? [] : catalogLines(asked, offered)),
        ["date", date(asked.date), date(offered.date)],
        ["time", time(asked), time(offered)],
        ["rooms", wish(asked, ofClass), roomSet([offer.roomId, ...offer.extraRoomIds])],
        ["price", money(asked.proposedPrice ?? ofClass?.price ?? null), money(price)],
        // On a class the cut is the class's, unless a revision or an exam got its own (BUG7).
        classCut
          ? offer.classRevisionCut
            ? ["cut", cutText(classCut), cutText(cut)]
            : null
          : ["cut", cutText(asked.shownCut ?? null), cutText(cut)],
        asked.kind !== "REGULAR" || offered.kind !== "REGULAR"
          ? ["revision", kindText(asked), offeredKind(offered, offer.revision)]
          : null,
      ],
      money: split(price, cut),
    };
  }

  function rescheduleLines(request: OfferRequest, offer: RequestOffer): { lines: Line[]; money: OfferView["money"] } {
    const asked = readRescheduleRequest(request.payload);
    const offered = readRescheduleRequest(request.counterPayload);
    return {
      lines: [
        ["date", date(asked.date), date(offered.date)],
        ["time", time(asked), time(offered)],
        ["rooms", wish(asked, sessionById.get(asked.sessionId)), roomSet([offer.roomId, ...offer.extraRoomIds])],
      ],
      money: null,
    };
  }

  return new Map(
    open.map((request) => {
      const { lines, money: takes } =
        request.type === "NEW_CLASS"
          ? classLines(request, request.offer)
          : request.type === "NEW_SESSION"
            ? sessionLines(request, request.offer)
            : rescheduleLines(request, request.offer);
      const rows = lines.flatMap((line): OfferRow[] =>
        line ? [{ field: line[0], asked: line[1], offered: line[2], changed: request.offer.changed.includes(line[0]) }] : [],
      );
      return [request.id, { id: request.id, rows, money: takes, deadline: formatDateTime(request.confirmBy, locale, timeZone) }];
    }),
  );
}
