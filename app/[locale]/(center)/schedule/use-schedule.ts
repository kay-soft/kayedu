"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";

import type { ScheduleClock, ScheduleWeek } from "@/lib/schedule-week";

const LAST_MINUTE = 24 * 60 - 1;

/**
 * The branch's clock on an open page: what the server said, plus the minutes
 * since. It asks nobody (D-BUG10-9: no polling) — it only moves the line at the
 * time now, so a gap that has gone stops being pressable. `newDay` = midnight
 * has passed, and the page says so beside Refresh.
 */
export function useScheduleClock(week: ScheduleWeek, readAt: string): ScheduleClock & { newDay: boolean } {
  const [passed, setPassed] = useState({ readAt, minutes: 0 });
  useEffect(() => {
    const started = Date.now();
    const tick = setInterval(() => setPassed({ readAt, minutes: Math.floor((Date.now() - started) / 60_000) }), 15_000);
    return () => clearInterval(tick);
  }, [readAt]);
  const minutes = week.nowMinutes + (passed.readAt === readAt ? passed.minutes : 0);
  return { today: week.today, pausedUntil: week.pausedUntil, nowMinutes: Math.min(minutes, LAST_MINUTE), newDay: minutes > LAST_MINUTE };
}

export type ScheduleView = {
  day: string;
  roomId: string | null;
  teacherId: string | null;
  cancelled: boolean;
  requests: boolean;
};

type AddressKey = "day" | "room" | "teacher" | "cancelled" | "requests";

/**
 * What is being looked at lives in the address, so it can be sent, reloaded and
 * kept through a language switch. It is changed without a request: the nine days
 * are already here (D-BUG10-7). A day, room or teacher that is not this branch's
 * is simply not there, and today and "all" are shown.
 */
export function useScheduleView(week: ScheduleWeek): [ScheduleView, (change: Partial<Record<AddressKey, string | null>>) => void] {
  const params = useSearchParams();
  const known = (key: AddressKey, ids: readonly string[]) => {
    const value = params.get(key);
    return value !== null && ids.includes(value) ? value : null;
  };
  const view: ScheduleView = {
    day: known("day", week.days.map((day) => day.day)) ?? week.today,
    roomId: known("room", week.rooms.map((room) => room.id)),
    teacherId: known("teacher", week.teachers.map((teacher) => teacher.id)),
    cancelled: params.get("cancelled") === "1",
    requests: params.get("requests") !== "0",
  };
  function change(next: Partial<Record<AddressKey, string | null>>) {
    const query = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(next)) {
      if (value) query.set(key, value);
      else query.delete(key);
    }
    const search = query.toString();
    window.history.replaceState(null, "", window.location.pathname + (search ? `?${search}` : ""));
  }
  return [view, change];
}

const CELL = "[data-cell]";

/**
 * A grid of times by keyboard: one Tab stop for the whole grid, the arrows move
 * inside it. Along a row they go by time — so in Arabic, where time runs right to
 * left, Left is later — and between rows to whatever is there at that time.
 * Every cell is a button with `tabIndex={-1}`, `data-cell`, `data-row`, and the
 * minutes it covers; `data-home` marks where Tab arrives first.
 */
export function useTimeGrid<T extends HTMLElement>() {
  const grid = useRef<T>(null);
  const last = useRef<HTMLElement | null>(null);

  // After every render: exactly one cell is reachable by Tab, whatever was drawn or taken away.
  useEffect(() => {
    if (!grid.current) return;
    const cells = [...grid.current.querySelectorAll<HTMLElement>(CELL)];
    const stop =
      (last.current && cells.includes(last.current) ? last.current : null) ??
      cells.find((cell) => cell.dataset.home !== undefined) ??
      cells[0];
    for (const cell of cells) cell.tabIndex = cell === stop ? 0 : -1;
  });

  function reach(cell: HTMLElement | null | undefined) {
    if (!cell) return;
    if (last.current) last.current.tabIndex = -1;
    last.current = cell;
    cell.tabIndex = 0;
  }

  function onKeyDown(event: KeyboardEvent<T>) {
    const from = (event.target as HTMLElement).closest<HTMLElement>(CELL);
    if (!from || !grid.current || event.altKey || event.ctrlKey || event.metaKey) return;
    const rtl = getComputedStyle(grid.current).direction === "rtl";
    const cells = [...grid.current.querySelectorAll<HTMLElement>(CELL)];
    const row = cells.filter((cell) => cell.dataset.row === from.dataset.row);
    const at = row.indexOf(from);
    const rows = [...new Set(cells.map((cell) => cell.dataset.row))];
    const middle = (cell: HTMLElement) => (Number(cell.dataset.from) + Number(cell.dataset.to)) / 2;
    const beside = (step: number) => {
      const next = rows[rows.indexOf(from.dataset.row) + step];
      if (next === undefined) return null;
      return cells
        .filter((cell) => cell.dataset.row === next)
        .reduce<HTMLElement | null>(
          (best, cell) => (!best || Math.abs(middle(cell) - middle(from)) < Math.abs(middle(best) - middle(from)) ? cell : best),
          null,
        );
    };
    const targets: Record<string, () => HTMLElement | null | undefined> = {
      ArrowRight: () => row[at + (rtl ? -1 : 1)],
      ArrowLeft: () => row[at + (rtl ? 1 : -1)],
      ArrowDown: () => beside(1),
      ArrowUp: () => beside(-1),
      Home: () => row[0],
      End: () => row.at(-1),
    };
    const target = targets[event.key];
    if (!target) return;
    event.preventDefault();
    const cell = target();
    reach(cell);
    cell?.focus();
  }

  return {
    ref: grid,
    onKeyDown,
    onFocus: (event: { target: EventTarget }) => reach((event.target as HTMLElement).closest<HTMLElement>(CELL)),
  };
}
