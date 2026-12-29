"use client";

import { checkRoomsFreeAction, type RoomsFreeInput } from "@/app/[locale]/(center)/conflicts/actions";
import type { RoomClock } from "@/components/shared/room-times";
import type { RoomChoice } from "@/lib/db/room-availability";
import { useLiveAnswer } from "@/lib/ui/use-live-answer";

/** What `RoomSetPicker` marks: every room, the chosen set, and how many weekly rows were asked about. */
export type RoomsFree = { rooms: RoomChoice[]; chosen: RoomChoice | null; clock: RoomClock; rows: number };

export const NOTHING_CHECKED: RoomsFree = { rooms: [], chosen: null, clock: null, rows: 1 };

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/**
 * BUG2 (note 2) — which rooms of a branch form are busy, live. `null` = no day
 * and time to check yet. Choosing a room keeps every mark (the day and times are
 * the same); a changed day, time or length clears them until the new answer.
 */
export function useRoomsFree(question: RoomsFreeInput | null): RoomsFree {
  const { last } = useLiveAnswer(question, checkRoomsFreeAction, 300);
  if (!question || !last?.answer) return NOTHING_CHECKED;
  const about = (asked: RoomsFreeInput) => JSON.stringify({ ...asked, rooms: null });
  if (about(last.asked) !== about(question)) return NOTHING_CHECKED;
  const { answer } = last;
  return {
    rooms: answer.rooms,
    // A room just ticked is known already unless it is a set of three: then its answer is on its way.
    chosen:
      question.rooms.length === 0
        ? null
        : sameSet(last.asked.rooms, question.rooms)
          ? answer.chosen
          : (answer.rooms.find((room) => sameSet(room.roomIds, question.rooms)) ?? null),
    clock: answer.nowMinutes === null ? null : { nowMinutes: answer.nowMinutes, receivedAt: last.receivedAt },
    rows: question.request.kind === "class" ? question.request.slots.length : 1,
  };
}
