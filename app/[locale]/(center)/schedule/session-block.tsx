"use client";

import { BookOpenCheck, Check, CircleSlash, ClipboardPen, DoorOpen, UserRound, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactElement, ReactNode } from "react";

import type { ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { LinkButton } from "@/components/shared/link-button";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ROUTES } from "@/lib/routes";
import type { ScheduleRequest, ScheduleSession } from "@/lib/schedule-week";
import { cn } from "@/lib/utils";

/**
 * How a session looks on the Schedule (BUG10, docs/04 §26): the same meanings as
 * everywhere else, each with a word or an icon beside its colour. What it is
 * comes first when it is ahead (an exam orange, a revision in the branch's
 * colour, a regular one blue for upcoming); live is green, finished is quiet,
 * cancelled is struck through.
 */
export function blockLook(session: ScheduleSession): string {
  if (session.status === "CANCELLED") return "border-s-border-strong bg-surface-subtle";
  if (session.status === "LIVE") return "border-s-success bg-success-bg";
  if (session.status !== "SCHEDULED") return "border-s-border-strong bg-surface-active";
  if (session.kind === "exam") return "border-s-exam bg-exam-bg";
  // Its tint is see-through: the lane's own colour is laid under it.
  if (session.kind === "revision") return "border-s-brand bg-surface bg-linear-to-r from-brand/10 to-brand/10";
  return "border-s-info bg-info-bg";
}

const STATUS = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

/** The word and the icon on a block: an exam, a revision, live, finished or cancelled. */
export function BlockMark({ session }: { session: ScheduleSession }) {
  const tKind = useTranslations("Sessions.kind");
  const tStatus = useTranslations("Sessions.status");
  const mark = "inline-flex shrink-0 items-center gap-1 text-xs leading-none font-medium [&_svg]:size-3";
  return (
    <>
      {session.kind === "exam" || session.kind === "revision" ? (
        <span className={cn(mark, session.kind === "exam" ? "text-exam-fg" : "text-brand")}>
          {session.kind === "exam" ? <ClipboardPen aria-hidden /> : <BookOpenCheck aria-hidden />}
          <span className="hidden @[12rem]/block:inline">{tKind(session.kind)}</span>
        </span>
      ) : null}
      {session.status === "SCHEDULED" ? null : (
        <span className={cn(mark, session.status === "LIVE" ? "text-success-fg" : "text-text-secondary")}>
          {session.status === "LIVE" ? <span aria-hidden className="size-1.5 rounded-full bg-success" /> : session.status === "CANCELLED" ? <CircleSlash aria-hidden /> : <Check aria-hidden />}
          <span className={cn("hidden", session.kind === "exam" || session.kind === "revision" ? "@[16rem]/block:inline" : "@[12rem]/block:inline")}>{tStatus(session.status)}</span>
        </span>
      )}
    </>
  );
}

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-text-secondary [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-text-muted">
      {icon}
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** The small card behind a session: what it is, when, where, who teaches it, how full — and Open session. */
export function SessionPopover({ session, text, children }: { session: ScheduleSession; text: ScheduleText; children: ReactElement }) {
  const t = useTranslations("Schedule.day");
  const tStatus = useTranslations("Sessions.status");
  return (
    <Popover>
      <PopoverTrigger render={children} />
      <PopoverContent className="w-72 p-4" aria-label={session.label}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap gap-1.5 empty:hidden">
              <Badge variant={STATUS[session.status]} pulse={session.status === "LIVE"}>
                {tStatus(session.status)}
              </Badge>
              <SessionKindBadge kind={session.kind} />
            </div>
            <p dir="auto" className="max-w-full self-start font-semibold break-words text-text-primary">
              {session.label}
            </p>
            <p className="tabular-nums text-text-primary">{text.range(session)}</p>
          </div>
          <div className="flex flex-col gap-1.5 text-sm">
            <Fact icon={<DoorOpen aria-hidden />}>{text.together(session.roomIds) || t("noRoom")}</Fact>
            {session.teacherName ? (
              <Fact icon={<UserRound aria-hidden />}>
                <span dir="auto">{session.teacherName}</span>
              </Fact>
            ) : null}
            <Fact icon={<Users aria-hidden />}>{text.taken(session.seats)}</Fact>
          </div>
          <LinkButton href={ROUTES.centerSession(session.id)} prefetch={false} className="w-full">
            {t("openSession")}
          </LinkButton>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The small card behind a request: who asked and for what — and where it is answered. */
export function RequestPopover({ request, text, children }: { request: ScheduleRequest; text: ScheduleText; children: ReactElement }) {
  const t = useTranslations("Schedule.day");
  return (
    <Popover>
      <PopoverTrigger render={children} />
      <PopoverContent className="w-72 p-4" aria-label={t("askedFor", { name: request.label })}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Badge variant="warning" className="border border-dashed border-warning">
              {t("asked")}
            </Badge>
            <p dir="auto" className="max-w-full self-start font-semibold break-words text-text-primary">
              {request.label}
            </p>
            <p className="tabular-nums text-text-primary">{text.range(request)}</p>
          </div>
          <div className="flex flex-col gap-1.5 text-sm">
            <Fact icon={<DoorOpen aria-hidden />}>{text.together(request.roomIds) || t("anyRoom")}</Fact>
            {request.teacherName ? (
              <Fact icon={<UserRound aria-hidden />}>
                <span dir="auto">{request.teacherName}</span>
              </Fact>
            ) : null}
          </div>
          <p className="text-xs text-text-muted">{t("askedHint")}</p>
          <LinkButton href={`${ROUTES.centerApprovals}?type=${request.type === "class" ? "classRequests" : "sessionRequests"}`} prefetch={false} className="w-full">
            {t("openRequest")}
          </LinkButton>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Everything a block says, for a screen reader and for a pointer that rests on it. */
export function useSessionLabel(text: ScheduleText) {
  const t = useTranslations("Schedule.day");
  const tKind = useTranslations("Sessions.kind");
  const tStatus = useTranslations("Sessions.status");
  return (session: ScheduleSession) =>
    [
      session.label,
      text.range(session),
      text.together(session.roomIds) || t("noRoom"),
      session.teacherName,
      text.taken(session.seats),
      session.kind === "class" ? null : tKind(session.kind),
      tStatus(session.status),
    ]
      .filter(Boolean)
      .join(". ");
}
