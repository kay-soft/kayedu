"use client";

import { useState, type ReactNode } from "react";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Checkbox } from "@/components/ui/checkbox";
import { formatDate, formatNumber, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import type { SlotConflictInfo } from "@/lib/scheduling";
import { cn } from "@/lib/utils";

/**
 * SlotConflictNotice (R3, docs/04-design-system.md §11.12) — the one way a
 * double-booked room or teacher is shown, in every form that writes a slot.
 *
 * An amber notice (`--warning` / `--warning-bg`, the "attention" pair) listing
 * each clash in full — "Room 1 is already booked by Maths · Grade 5,
 * 4:00–6:00 PM on 12 Nov" — and an "I understand, create anyway" checkbox
 * posted as `confirmConflicts`; the form keeps its submit disabled until it is
 * ticked. Z3 (D-Z03 item 4): every branch warns — there is no Block mode and
 * no red variant any more. Purely presentational — the server re-checks on
 * submit and refuses an unconfirmed conflict whatever this showed.
 *
 * Y5 (D-Y05): each line names the other booking — its class or session, its
 * teacher (a room line) or room (a teacher line), date and time — and the
 * name links to it: the clashing session's page, else the class's page, in
 * a **new tab** so the dialog keeps what was typed. `workspaceId` points the
 * links at a PERSONAL workspace's own pages instead of the branch's.
 *
 * AA14 (U2): the same notice lists a time outside the branch's opening hours
 * ("hours" lines) — staff are warned, never refused — under the one tick.
 *
 * Z-FIX2 (D-Z-FIX2): this module imports no Server Action, so a PERSONAL
 * workspace's forms — the owner's and an assistant's — use it without
 * reaching the branch's conflict preview. A branch form takes the notice and
 * `useSlotConflicts` (the live preview) from `components/center/slot-conflict-notice.tsx`.
 */
export function SlotConflictNotice({
  conflicts,
  confirmed,
  onConfirmedChange,
  idPrefix,
  className,
  workspaceId,
  labels,
}: {
  conflicts: SlotConflictInfo[];
  confirmed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
  idPrefix: string;
  className?: string;
  /** A PERSONAL workspace's form: link to the workspace's class and session pages. */
  workspaceId?: string;
  /**
   * Y6 — wording for a write that is not a create (restoring a holiday's
   * sessions): what the tick says.
   */
  labels?: { confirm?: string };
}) {
  const t = useTranslations("RoomSets.conflicts");
  const tDays = useTranslations("Classes");
  const locale = useLocale();

  if (conflicts.length === 0) return null;
  const dayNames = tDays.raw("dayNames") as string[];

  const hrefFor = (conflict: SlotConflictInfo): string | null => {
    if (conflict.sessionId) {
      return workspaceId
        ? ROUTES.teacherWorkspaceSession(workspaceId, conflict.sessionId)
        : ROUTES.centerSession(conflict.sessionId);
    }
    if (conflict.classGroupId) {
      return workspaceId
        ? ROUTES.teacherWorkspaceClass(workspaceId, conflict.classGroupId)
        : ROUTES.centerClass(conflict.classGroupId);
    }
    return null;
  };

  const booked = conflicts.some((conflict) => conflict.type !== "hours");
  const outside = conflicts.some((conflict) => conflict.type === "hours");

  const hoursLine = (conflict: SlotConflictInfo) => {
    const closed = conflict.hours?.closed || !conflict.hours?.opensAt || !conflict.hours.closesAt;
    const dates = conflict.dates ?? 1;
    const values = {
      hours: closed ? "" : formatTimeRange(conflict.hours!.opensAt!, conflict.hours!.closesAt!, locale),
      time: conflict.startTime && conflict.endTime ? formatTimeRange(conflict.startTime, conflict.endTime, locale) : "",
      day:
        dates > 1 && conflict.dayOfWeek !== null
          ? (dayNames[conflict.dayOfWeek] ?? "")
          : conflict.date
            ? formatDate(new Date(`${conflict.date}T12:00:00.000Z`), locale)
            : "",
      dates: formatNumber(dates, locale),
      count: dates,
    };
    const kind = closed ? "closed" : "outside";
    return t(dates > 1 ? `${kind}Weekly` : `${kind}OnDate`, values);
  };

  const line = (conflict: SlotConflictInfo) => {
    if (conflict.type === "hours") return hoursLine(conflict);
    const time =
      conflict.startTime && conflict.endTime
        ? formatTimeRange(conflict.startTime, conflict.endTime, locale)
        : "";
    const href = hrefFor(conflict);
    const values = {
      room: conflict.roomName ?? t("unknownRoom"),
      teacher: conflict.teacherName ?? t("unknownTeacher"),
      className: conflict.className,
      bookedTeacher: conflict.bookedTeacherName ?? "",
      withTeacher: conflict.bookedTeacherName ? "yes" : "no",
      bookedRoom: conflict.bookedRoomName ?? "",
      withRoom: conflict.bookedRoomName ? "yes" : "no",
      time,
      link: (chunks: ReactNode) =>
        href ? (
          <Link
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-baseline gap-0.5 font-medium text-text-primary underline underline-offset-2 hover:text-brand focus-ring rounded-sm"
          >
            {chunks}
            <ExternalLink className="size-3 shrink-0 self-center" aria-hidden />
            <span className="sr-only">{t("opensInNewTab")}</span>
          </Link>
        ) : (
          <span className="font-medium text-text-primary">{chunks}</span>
        ),
    };
    const kind = conflict.type === "room" ? "room" : "teacher";
    if (conflict.date) {
      // Noon UTC so the calendar day never shifts in any viewer's timezone.
      const date = formatDate(new Date(`${conflict.date}T12:00:00.000Z`), locale);
      return t.rich(`${kind}OnDate`, { ...values, date });
    }
    if (conflict.dayOfWeek !== null) {
      return t.rich(`${kind}Weekly`, { ...values, day: dayNames[conflict.dayOfWeek] ?? "" });
    }
    return t.rich(`${kind}Plain`, values);
  };

  return (
    <div
      role="status"
      data-slot-conflicts=""
      className={cn(
        "flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-bg p-3 text-sm text-warning-fg",
        className,
      )}
    >
      <p className="flex items-start gap-2 font-medium">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0">{t(booked ? (outside ? "warnTitleBoth" : "warnTitle") : "warnTitleHours")}</span>
      </p>
      <ul className="flex flex-col gap-1 ps-6">
        {conflicts.map((conflict, index) => (
          <li key={index} className="list-disc">
            {line(conflict)}
          </li>
        ))}
      </ul>
      <label
        htmlFor={`${idPrefix}-confirm-conflicts`}
        className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md ps-1 text-text-primary"
      >
        <Checkbox
          id={`${idPrefix}-confirm-conflicts`}
          name="confirmConflicts"
          checked={confirmed}
          onCheckedChange={(checked) => onConfirmedChange(checked === true)}
        />
        <span className="flex flex-col">
          <span className="font-medium">{labels?.confirm ?? t(booked ? "confirm" : "confirmHours")}</span>
          <span className="text-xs text-text-secondary">{t(booked ? "confirmHint" : "confirmHoursHint")}</span>
        </span>
      </label>
    </div>
  );
}

/** A stable identity for a conflict list — a new list needs a new tick. */
function conflictsKey(conflicts: SlotConflictInfo[]): string {
  return JSON.stringify(conflicts);
}

/** What a submit came back with: the server's own conflict list. */
export type SlotConflictRefusal = { conflicts?: SlotConflictInfo[]; conflictPolicy?: "WARN" | "DENY" };

/**
 * The confirmation half of a slot form's conflict state (R3), over a list
 * the live preview found (`previewConflicts`, possibly none):
 * - the server's own refusal list (`refused`) when a submit came back with
 *   one, which wins while the preview has found nothing (it is authoritative
 *   for what was submitted);
 * - the confirmation tick, which resets whenever the list changes, so a tick
 *   given for one clash never silently covers a different one;
 * - `blocked`: whether the form's submit must stay disabled.
 */
export function useConflictConfirmation(
  previewConflicts: SlotConflictInfo[],
  previewPolicy: "WARN" | "DENY",
  refused?: SlotConflictRefusal,
) {
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null);
  const useRefusal = previewConflicts.length === 0 && (refused?.conflicts?.length ?? 0) > 0;
  const conflicts = useRefusal ? (refused?.conflicts ?? []) : previewConflicts;
  const policy = useRefusal ? (refused?.conflictPolicy ?? "WARN") : previewPolicy;
  const key = conflictsKey(conflicts);
  const confirmed = conflicts.length > 0 && confirmedKey === key;

  return {
    conflicts,
    policy,
    confirmed,
    setConfirmed: (value: boolean) => setConfirmedKey(value ? key : null),
    blocked: conflicts.length > 0 && !confirmed,
  };
}

/**
 * A slot form with no live preview — a PERSONAL workspace's (W8a): the
 * server's refusal list only. The same state as the branch's
 * `useSlotConflicts(null, refused)`, without importing the branch's preview
 * action (Z-FIX2, D-Z-FIX2).
 */
export function useRefusedSlotConflicts(refused?: SlotConflictRefusal) {
  return { ...useConflictConfirmation([], "WARN", refused), holiday: false };
}
