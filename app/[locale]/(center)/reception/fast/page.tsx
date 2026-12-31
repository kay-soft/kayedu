import { AlertTriangle, CalendarClock, Clock, DoorOpen, UserRound, Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { FastNameForm } from "@/app/[locale]/(center)/reception/fast/fast-name-form";
import { QuickSessionButton } from "@/app/[locale]/(center)/reception/fast/quick-session";
import { teacherOptionsFrom } from "@/app/[locale]/(center)/sessions/new-session-data";
import { FastNames } from "@/components/center/fast-names";
import { SessionDiscountBadge } from "@/components/center/session-discount-button";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { offersMethodChange } from "@/lib/auth/method-correction";
import { moneyReadOnly } from "@/lib/auth/support";
import { ctxCan, getTenantContext, requirePermission, type TenantContext } from "@/lib/auth/tenant";
import { systemDefaultsById } from "@/lib/catalog";
import { buildCatalogPicker } from "@/lib/catalog-picker";
import { prisma } from "@/lib/db/client";
import { sessionDiscountStamp, sessionDiscountView } from "@/lib/db/discounts";
import { listFastNames, namesFromLastTime } from "@/lib/db/fast-attendance";
import { rowMethodsOf } from "@/lib/db/method-corrections";
import { loadReceptionSessions, validateReceptionSession } from "@/lib/db/reception";
import { scoped } from "@/lib/db/scoped";
import { sessionTimeZone } from "@/lib/db/session-lifecycle";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import { centreReadFloor } from "@/lib/db/visibility";
import { fastNameRow } from "@/lib/fast-name-rows";
import { formatDay, formatMoney, formatNumber, formatTime, formatTimeRange } from "@/lib/format";
import { Link, redirect } from "@/lib/i18n/navigation";
import { singleMethod } from "@/lib/method-correction";
import { displayName } from "@/lib/person-name";
import { effectiveCapacity, isOverRoomCapacity } from "@/lib/rooms";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";

type Db = ReturnType<typeof scoped>;

/**
 * **Fast attendance (ADD8, D-ADD8)** — a teacher walked in with their students,
 * or will not give any details: pick the session, type names only, take the
 * money, go on.
 *
 * Without `?session=` it is today's sessions the desk may attend now — the desk's
 * own list and rule (`loadReceptionSessions`, `canAttend`). With it, the id is
 * untrusted and checked again on every request (`validateReceptionSession`), as in
 * the desk's session mode. The people here are not students: nothing on this page
 * looks anyone up, and a name typed is found nowhere else.
 */
export default async function FastAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string; notice?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  // The desk's own rights to check in and to take a payment: no new permission.
  await requirePermission(ctx, "reception.use");
  await requirePermission(ctx, "attendance.record");
  await requirePermission(ctx, "payment.record");

  const { session: sessionParam, notice } = await searchParams;
  const db = scoped(ctx);
  const [t, quick] = await Promise.all([
    getTranslations("FastAttendance"),
    ctxCan(ctx, "session.manage") ? quickSessionProps(ctx, db) : null,
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        back={{ href: ROUTES.centerReception, label: t("back") }}
        compactOnPhone
        action={quick ? <QuickSessionButton {...quick} /> : null}
      />
      {notice === "sessionUnavailable" ? <FormMessage tone="info">{t("pick.unavailable")}</FormMessage> : null}
      {sessionParam ? <Attending ctx={ctx} db={db} sessionId={sessionParam} /> : <PickSession ctx={ctx} />}
    </div>
  );
}

/** Quick session's lists: the branch's own teachers, rooms, catalog and defaults. */
async function quickSessionProps(ctx: TenantContext, db: Db) {
  const [teachers, rooms, roomLinks, systems, grades, subjects, tCommon] = await Promise.all([
    db.teachers.list({ active: true }),
    db.rooms.list(),
    db.roomLinks.list(),
    db.educationSystems.list(),
    db.grades.list(),
    db.subjects.list(),
    getTranslations("Settings.common"),
  ]);
  return {
    teachers: teacherOptionsFrom(teachers, ctx.locale),
    catalog: buildCatalogPicker({ systems, grades, subjects }, (name) => `${name} · ${tCommon("inactive")}`),
    systemDefaults: systemDefaultsById(systems),
    rooms: rooms.map((room) => ({ id: room.id, name: room.name, capacity: room.capacity, active: room.active })),
    roomLinks,
    noneLabel: tCommon("none"),
    canAddTeacher: ctxCan(ctx, "teacher.manage"),
    timeZone: centreTimeZone(ctx.settings),
  };
}

/** Which session: only those the desk may attend now. */
async function PickSession({ ctx }: { ctx: TenantContext }) {
  const [t, tReception, locale] = await Promise.all([
    getTranslations("FastAttendance"),
    getTranslations("Reception"),
    getLocale(),
  ]);
  const cards = (
    await loadReceptionSessions(prisma, {
      centerId: ctx.center.id,
      locale,
      timeZone: centreTimeZone(ctx.settings),
      now: new Date(),
      permissions: { checkIn: true, end: false },
    })
  ).filter((card) => card.canAttend);

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{t("pick.title")}</CardTitle>
        <CardDescription>{t("pick.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {cards.length === 0 ? (
          <EmptyState compact icon={<CalendarClock />} title={t("pick.empty")} description={t("pick.emptyHint")} />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 3xl:grid-cols-4">
            {cards.map((card) => (
              <li key={card.id}>
                <Link
                  href={`${ROUTES.centerFastAttendance}?session=${encodeURIComponent(card.id)}`}
                  className="flex h-full min-h-11 flex-col gap-2 rounded-xl border border-border bg-surface p-4 transition-ui focus-ring hover:border-border-strong hover:bg-surface-hover active:bg-surface-active"
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 min-w-0 text-base font-semibold text-text-primary">{card.label}</span>
                    <Badge variant={card.displayStatus === "LIVE" ? "success" : "info"} pulse={card.displayStatus === "LIVE"} className="shrink-0">
                      {tReception(card.displayStatus === "LIVE" ? "status.LIVE" : "status.SCHEDULED")}
                    </Badge>
                  </span>
                  <SessionFacts
                    teacher={card.teacherName}
                    time={formatTimeRange(card.startTime, card.endTime, locale)}
                    rooms={card.rooms}
                    people={card.checkedIn}
                    seats={card.roomSeats}
                  />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Teacher, time, rooms and how many are in, with the desk's own warning once the room is over its seats. */
async function SessionFacts({
  teacher,
  time,
  rooms,
  people,
  seats,
  inline = false,
}: {
  teacher: string | null;
  time: string;
  rooms: readonly string[];
  people: number;
  /** 0 = the rooms have no limit set. */
  seats: number;
  inline?: boolean;
}) {
  const [t, locale] = await Promise.all([getTranslations("Reception"), getLocale()]);
  const line = "inline-flex min-w-0 items-center gap-1.5";
  const icon = "size-4 shrink-0 text-text-muted";
  return (
    <span className={inline ? "flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-secondary" : "flex flex-col gap-1.5 text-sm text-text-secondary"}>
      <span className={line}>
        <UserRound className={icon} aria-hidden />
        <span className="sr-only">{t("card.teacher")}</span>
        <span className="min-w-0 truncate">{teacher ?? "—"}</span>
      </span>
      <span className={line}>
        <Clock className={icon} aria-hidden />
        <span className="sr-only">{t("card.time")}</span>
        <span className="tabular-nums">{time}</span>
      </span>
      <span className={line}>
        <DoorOpen className={icon} aria-hidden />
        <span className="sr-only">{t("card.rooms")}</span>
        <span className="min-w-0 truncate">{rooms.join(" + ") || "—"}</span>
      </span>
      <span className={line}>
        <Users className={icon} aria-hidden />
        <span className="font-medium tabular-nums text-text-primary">
          {t("sessionMode.checkedInCount", { count: formatNumber(people, locale) })}
        </span>
      </span>
      {isOverRoomCapacity(people, seats) ? (
        <span className="inline-flex items-start gap-2 rounded-md bg-warning-bg px-2 py-1 text-xs font-medium text-warning-fg">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          {t("card.overRoomCapacity", { count: formatNumber(people, locale), seats: formatNumber(seats, locale) })}
        </span>
      ) : null}
    </span>
  );
}

/** One session: type the names, and see the ones that are in. */
async function Attending({ ctx, db, sessionId }: { ctx: TenantContext; db: Db; sessionId: string }) {
  const now = new Date();
  const locale = await getLocale();
  const centerId = ctx.center.id;
  const branchZone = centreTimeZone(ctx.settings);
  const check = await validateReceptionSession(prisma, { centerId, sessionId, timeZone: branchZone, now });
  const session = check.ok ? await db.sessions.findDetailById(sessionId) : null;
  if (!check.ok || !session) {
    return redirect({ href: `${ROUTES.centerFastAttendance}?notice=sessionUnavailable`, locale });
  }

  const [t, tReception, records, methods, last] = await Promise.all([
    getTranslations("FastAttendance"),
    getTranslations("Reception"),
    listFastNames(prisma, centerId, session.id),
    db.paymentMethods.listActive(),
    namesFromLastTime(prisma, centerId, session, centreReadFloor(ctx)),
  ]);
  const methodOf = await rowMethodsOf(
    prisma,
    centerId,
    "payment",
    records.flatMap(({ attendee }) =>
      (attendee?.payments ?? []).map((payment) => ({
        id: payment.id,
        total: payment.amount,
        parts: singleMethod(payment),
        voided: payment.voided,
      })),
    ),
    offersMethodChange(ctx, "payment"),
  );
  const rows = records.flatMap(({ id, name, attendee }) =>
    attendee ? [fastNameRow({ id, name, attendeeId: attendee.id, payments: attendee.payments }, methodOf)] : [],
  );

  const timeZone = sessionTimeZone(session, branchZone);
  const live = deriveSessionDisplayStatus(session, now, timeZone) === "LIVE";
  const rooms = session.room ? [session.room, ...session.extraRooms.map((extra) => extra.room)] : [];
  const people = session.attendees.filter((row) => row.attendanceStatus !== "ABSENT").length;
  const discount = sessionDiscountView(session);
  const priced = session.priceSnapshot > 0;
  const blocked = moneyReadOnly(ctx);
  const options = methods.map(({ id, name }) => ({ id, name }));

  return (
    <>
      <Card className="border-brand/40">
        <CardContent className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="flex flex-wrap items-center gap-2 text-base font-semibold text-pretty text-text-primary">
              {sessionDisplayName(locale, session)}
              {live ? (
                <Badge variant="success" pulse>
                  {tReception("status.LIVE")}
                </Badge>
              ) : null}
            </p>
            <SessionFacts
              inline
              teacher={displayName(session.teacher, locale)}
              time={formatTimeRange(session.startTime, session.endTime, locale)}
              rooms={rooms.map((room) => room.name)}
              people={people}
              seats={effectiveCapacity(rooms)}
            />
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-2 md:flex">
            <LinkButton href={ROUTES.centerFastAttendance}>{tReception("sessionMode.change")}</LinkButton>
            {ctxCan(ctx, "session.view") ? <LinkButton href={ROUTES.centerSession(session.id)}>{t("openSession")}</LinkButton> : null}
          </div>
        </CardContent>
      </Card>

      <FastNameForm
        key={session.id}
        sessionId={session.id}
        methods={blocked ? [] : options}
        moneyBlocked={blocked}
        priceLabel={priced ? formatMoney(session.priceSnapshot, locale) : null}
        discountNote={discount ? <SessionDiscountBadge discount={discount} /> : null}
        discountStamp={sessionDiscountStamp(session)}
        here={rows.map((row) => row.name)}
        last={
          last
            ? {
                when: `${formatDay(last.session.date, locale)} · ${formatTime(last.session.startTime, locale)}`,
                names: last.names,
              }
            : null
        }
      />

      <Card>
        <CardHeader>
          <CardTitle as="h2">{t("list.title", { count: rows.length })}</CardTitle>
          <CardDescription>{t("list.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <FastNames
            // The last one typed is the one the desk is looking for.
            rows={[...rows].reverse()}
            rights={{
              rename: true,
              remove: ctxCan(ctx, "attendance.correct"),
              recordPayment: true,
              void: ctxCan(ctx, "payment.void"),
              refund: ctxCan(ctx, "payment.refund"),
            }}
            paymentMethods={options}
            discount={
              priced
                ? {
                    sessionId: session.id,
                    sessionDiscount: discount,
                    stamp: sessionDiscountStamp(session),
                    canDiscount: ctxCan(ctx, "payment.discount"),
                  }
                : undefined
            }
            readOnly={false}
            timeZone={timeZone}
          />
        </CardContent>
      </Card>
    </>
  );
}
