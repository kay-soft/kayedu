"use client";

import { useState, useTransition, type ReactNode } from "react";
import { CalendarSearch, DoorOpen, Printer, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { NewSessionDialogContent, type NewSessionProps, type NewSessionSlot } from "@/app/[locale]/(center)/sessions/new-session-dialog";
import { DayBar } from "@/app/[locale]/(center)/schedule/day-bar";
import { DayGrid } from "@/app/[locale]/(center)/schedule/day-grid";
import { DayList } from "@/app/[locale]/(center)/schedule/day-list";
import { FreeTimeFinder, NEW_FINDER, type FinderState } from "@/app/[locale]/(center)/schedule/free-time-finder";
import { ThingsToLookAt } from "@/app/[locale]/(center)/schedule/look-at";
import { useScheduleText, type ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { useScheduleClock, useScheduleView, useTimeGrid } from "@/app/[locale]/(center)/schedule/use-schedule";
import { WeekRows, WeekTiles } from "@/app/[locale]/(center)/schedule/week-view";
import { DialogLauncher } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import {
  activeRooms,
  daySpan,
  dayState,
  daySummary,
  hourMarks,
  sessionCount,
  type ScheduleClock,
  type ScheduleDay,
  type ScheduleWeek,
} from "@/lib/schedule-week";
import { cn } from "@/lib/utils";

/** Opens New session on a free time. `onLeave`: closed without creating one. */
export type OpenSlot = (slot: NewSessionSlot, onLeave?: () => void) => void;

/**
 * **The center's Schedule** (BUG10, docs/04 §26): the week on top, the chosen day
 * below, and Find a free time in a window of its own (UP2). Everything on it comes from the one answer the
 * page brought (`lib/db/schedule-week.ts`) and is worked out by
 * `lib/schedule-week.ts`; only Refresh and New session go to the server.
 */
export function ScheduleBoard({
  week,
  readAt,
  updatedAt,
  branch,
  newSession,
  answersRequests,
  roomSettings,
}: {
  week: ScheduleWeek;
  /** When this was read: the instant, and as the branch's clock says it. */
  readAt: string;
  updatedAt: string;
  branch: string;
  /** Null for who may not create a session. */
  newSession: NewSessionProps | null;
  answersRequests: boolean;
  /** Whether this person may add rooms in Settings. */
  roomSettings: boolean;
}) {
  const t = useTranslations("Schedule");
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const clock = useScheduleClock(week, readAt);
  const [view, change] = useScheduleView(week);
  const text = useScheduleText(week.rooms, week.today);
  const [finder, setFinder] = useState<FinderState>(NEW_FINDER);
  const [finding, setFinding] = useState(false);
  // Opened from the button it starts at the top, with the last questions; from New session, where it was.
  const find = () => {
    setFinder((last) => ({ ...last, open: [], scrolled: 0 }));
    setFinding(true);
  };
  const day = week.days.find((entry) => entry.day === view.day)!;
  const choose = (next: string) => change({ day: next === week.today ? null : next });
  const refresh = () => startRefresh(() => router.refresh());
  const rooms = activeRooms(week.rooms).length;

  const header = (
    <PageHeader
      title={t("title")}
      description={t("subtitle")}
      compactOnPhone
      action={
        rooms === 0 ? undefined : (
          <>
            <div className="hidden items-center gap-1 md:flex">
              <p className={cn("text-sm tabular-nums", clock.newDay ? "font-medium text-warning-fg" : "text-text-muted")}>
                {clock.newDay ? t("newDay") : t("updated", { time: updatedAt })}
              </p>
              <Button variant="ghost" onClick={refresh} disabled={refreshing}>
                {refreshing ? <Spinner /> : <RefreshCw aria-hidden />}
                {t("refresh")}
              </Button>
              <LinkButton href={ROUTES.centerSchedulePrint} variant="outline" className="gap-2">
                <Printer className="size-4" aria-hidden />
                {t("print")}
              </LinkButton>
            </div>
            <Button className="h-11 w-full md:w-auto" onClick={find}>
              <CalendarSearch aria-hidden />
              {t("find.title")}
            </Button>
          </>
        )
      }
    />
  );

  if (rooms === 0) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <div className="rounded-xl border border-border bg-card shadow-card">
          <EmptyState
            icon={<DoorOpen />}
            tone="info"
            title={t("noRooms.title")}
            description={roomSettings ? t("noRooms.hint") : t("noRooms.ask")}
            action={roomSettings ? <LinkButton href={ROUTES.centerSettingsRooms}>{t("noRooms.action")}</LinkButton> : undefined}
          />
        </div>
      </div>
    );
  }

  return (
    <NewSessionLauncher newSession={newSession}>
      {(openSlot) => {
        return (
          <div className="flex flex-col gap-4">
            {header}
            {week.pausedUntil ? <FormMessage tone="warning">{t("pausedUntil", { day: text.longDay(week.pausedUntil) })}</FormMessage> : null}

            <div className="min-w-0">
              <WeekRows week={week} clock={clock} text={text} chosen={day.day} onChoose={choose} />
              <WeekTiles
                week={week}
                clock={clock}
                text={text}
                chosen={day.day}
                onChoose={choose}
                refresh={{ label: `${t("refresh")}. ${t("updated", { time: updatedAt })}`, time: updatedAt, pending: refreshing, run: refresh }}
              />
            </div>

            <DaySection
              {...{ week, day, clock, text, view, change, answersRequests, openSlot }}
              length={finder.minutes}
            />

            {/* From `md` it is in the header. */}
            <LinkButton href={ROUTES.centerSchedulePrint} variant="ghost" className="gap-2 md:hidden">
              <Printer className="size-4" aria-hidden />
              {t("print")}
            </LinkButton>

            <FreeTimeFinder
              {...{ week, clock, text, branch }}
              open={finding}
              onOpenChange={setFinding}
              state={finder}
              onState={setFinder}
              openSlot={
                openSlot
                  ? (slot) => {
                      setFinding(false);
                      openSlot(slot, () => setFinding(true));
                    }
                  : null
              }
            />
          </div>
        );
      }}
    </NewSessionLauncher>
  );
}

/** One New session dialog for the whole page; `children` is given what opens it, or null for who may not create one. */
function NewSessionLauncher({ newSession, children }: { newSession: NewSessionProps | null; children: (openSlot: OpenSlot | null) => ReactNode }) {
  const [pressed, setPressed] = useState<{ slot: NewSessionSlot; onLeave?: () => void } | undefined>(undefined);
  if (!newSession) return children(null);
  return (
    <DialogLauncher
      draft="new-session"
      button={(openDialog) =>
        children((slot, onLeave) => {
          setPressed({ slot, onLeave });
          openDialog();
        })
      }
      render={(dialog) => <NewSessionDialogContent {...dialog} {...newSession} slot={pressed?.slot} onLeave={pressed?.onLeave} />}
    />
  );
}

function DaySection({
  week,
  day,
  clock,
  text,
  view,
  change,
  answersRequests,
  openSlot,
  length,
}: {
  week: ScheduleWeek;
  day: ScheduleDay;
  clock: ScheduleClock;
  text: ScheduleText;
  view: ReturnType<typeof useScheduleView>[0];
  change: ReturnType<typeof useScheduleView>[1];
  answersRequests: boolean;
  openSlot: OpenSlot | null;
  length: number;
}) {
  const t = useTranslations("Schedule.day");
  const tPicker = useTranslations("Pickers.teacher");
  const locale = useLocale();
  const [tip, setTip] = useState<number | null>(null);
  const bar = useTimeGrid<HTMLDivElement>();
  const summary = daySummary(day, week.rooms, clock);
  const shut = text.shut(summary);
  const count = sessionCount(day);
  const cancelled = day.sessions.length - count;
  const nothing = count === 0 && day.requests.length === 0 && (cancelled === 0 || !view.cancelled);
  const span = daySpan(day);
  const facts = [shut ?? text.hours(day), text.sessions(count), day.day < clock.today ? null : text.summary(summary)].filter(Boolean);
  const near = text.near(day.day);

  return (
    <section aria-label={text.longDay(day.day)} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-card md:p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-text-primary md:text-lg">{near ? `${near} · ${text.longDay(day.day)}` : text.longDay(day.day)}</h2>
          <p className="mt-0.5 text-sm text-text-secondary">{facts.join(" · ")}</p>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:justify-end">
          <Select
            aria-label={t("room")}
            className="lg:w-40"
            value={view.roomId ?? ""}
            onValueChange={(value) => change({ room: value || null })}
            options={[{ value: "", label: t("allRooms") }, ...week.rooms.filter((room) => room.active || room.id === view.roomId).map((room) => ({ value: room.id, label: room.name }))]}
          />
          <Combobox
            id="schedule-teacher"
            className="lg:w-52"
            people
            options={week.teachers.filter((teacher) => teacher.active || teacher.id === view.teacherId).map((teacher) => ({ value: teacher.id, label: teacher.name }))}
            value={view.teacherId ?? ""}
            onValueChange={(value) => change({ teacher: value || null })}
            placeholder={t("allTeachers")}
            aria-label={t("teacher")}
            emptyLabel={tPicker("empty")}
            clearLabel={tPicker("clear")}
            openLabel={tPicker("open")}
          />
          {cancelled > 0 ? (
            <ShowToggle on={view.cancelled} onChange={(on) => change({ cancelled: on ? "1" : null })}>
              {t("showCancelled", { count: text.number(cancelled) })}
            </ShowToggle>
          ) : null}
          {answersRequests && day.requests.length > 0 ? (
            <ShowToggle on={view.requests} onChange={(on) => change({ requests: on ? null : "0" })}>
              {t("showRequests", { count: text.number(day.requests.length) })}
            </ShowToggle>
          ) : null}
        </div>
      </div>

      <ThingsToLookAt day={day} text={text} />

      {nothing && shut ? (
        <EmptyState compact icon={<DoorOpen />} title={shut} description={t(`shut.${dayState(day) as "closed" | "holiday" | "paused"}`)} />
      ) : (
        <>
          {nothing ? (
            <p className="rounded-lg bg-surface-subtle px-3 py-2 text-sm text-text-secondary">
              {day.day < clock.today
                ? t("nothingWas")
                : t("nothingBooked", { count: activeRooms(week.rooms).length, formatted: text.number(activeRooms(week.rooms).length) })}
            </p>
          ) : null}
          <div className="hidden md:block">
            <DayGrid {...{ week, day, clock, text, view, length, openSlot }} />
          </div>
          <div className="flex flex-col gap-3 md:hidden">
            <div {...bar} role="grid" aria-label={t("barLabel", { day: text.longDay(day.day) })}>
              <div role="row">
                <DayBar {...{ day, clock, span, text, tip }} rooms={week.rooms} marks={hourMarks(span, 12)} row={day.day} onTip={setTip} className="h-11" />
              </div>
              <p aria-hidden className="mt-1 flex justify-between text-xs tabular-nums text-text-muted">
                <span>{text.hour(span.from / 60)}</span>
                <span>{text.hour(span.to / 60)}</span>
              </p>
            </div>
            <DayList {...{ week, day, clock, text, view, length, openSlot }} key={`${locale}|${day.day}`} />
          </div>
        </>
      )}
    </section>
  );
}

/** A filter that is on or off, drawn as a button that stays pressed. */
function ShowToggle({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={cn(
        "flex min-h-11 items-center justify-center rounded-lg border px-3 text-center text-sm transition-ui focus-ring",
        on ? "border-brand bg-brand/10 font-medium text-brand" : "border-border-control text-text-secondary hover:bg-surface-hover active:bg-surface-active",
      )}
    >
      {children}
    </button>
  );
}
