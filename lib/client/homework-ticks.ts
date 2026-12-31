import { DRAFT_PREFIX, type DraftStorage } from "@/lib/client/draft-store";
import { NOTEBOOK_MARKS, type NotebookMark } from "@/lib/notebook-homework";

/**
 * ADD1 (D-ADD1-6) — the homework ticks not saved yet, kept in this tab until
 * the server has them. **Not a form draft**: a draft lives only across a
 * language switch (D-AA14-24), these also survive a reload or a lost
 * connection, because a teacher ticks 40 students in a room with no signal.
 *
 * Kept: student ids and the three answers, under the draft prefix — so signing
 * out clears them with the drafts — the person, the branch and the homework.
 * Never a name, and nothing once it is saved.
 */
export type Tick = { mark: NotebookMark | null; was: NotebookMark | null };
export type Ticks = Record<string, Tick>;

export function ticksKey(owner: string, homeworkId: string): string {
  return `${DRAFT_PREFIX}${owner}|homework-ticks|${homeworkId}`;
}

const isMark = (value: unknown): value is NotebookMark | null => value === null || (NOTEBOOK_MARKS as readonly unknown[]).includes(value);

/** What was ticked and not saved, for students still in the list. */
export function readTicks(storage: DraftStorage, key: string, students: ReadonlySet<string>): Ticks {
  try {
    const stored = JSON.parse(storage.getItem(key) ?? "{}") as Record<string, Partial<Tick> | null>;
    const ticks: Ticks = {};
    for (const [id, tick] of Object.entries(stored)) {
      if (tick && students.has(id) && isMark(tick.mark) && isMark(tick.was)) ticks[id] = { mark: tick.mark, was: tick.was };
    }
    return ticks;
  } catch {
    // Blocked storage, or a value that is not ours: nothing was kept.
    return {};
  }
}

export function writeTicks(storage: DraftStorage, key: string, ticks: Ticks): void {
  try {
    if (Object.keys(ticks).length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(ticks));
  } catch {
    // Full or blocked storage: the ticks stay on the page, and Save still works.
  }
}

/** One press. Pressing the chosen answer takes it back; back to what is saved is no change. */
export function pressTick(ticks: Ticks, id: string, saved: NotebookMark | null, pressed: NotebookMark): Ticks {
  const shown = ticks[id] ? ticks[id].mark : saved;
  return withTick(ticks, id, saved, shown === pressed ? null : pressed);
}

/** "Everyone did it": Done for whoever has no answer yet. An answer already given stays. */
export function tickEveryone(ticks: Ticks, students: readonly { id: string; saved: NotebookMark | null }[]): Ticks {
  return students.reduce((all, { id, saved }) => ((all[id] ? all[id].mark : saved) === null ? withTick(all, id, saved, "DONE") : all), ticks);
}

function withTick(ticks: Ticks, id: string, saved: NotebookMark | null, mark: NotebookMark | null): Ticks {
  const next = { ...ticks };
  if (mark === saved) delete next[id];
  else next[id] = { mark, was: ticks[id]?.was ?? saved };
  return next;
}

/** After a save: what was sent is saved; what was pressed while it was on its way is still to send. */
export function afterSave(ticks: Ticks, sent: Ticks, marks: Record<string, NotebookMark>): Ticks {
  const left: Ticks = {};
  for (const [id, tick] of Object.entries(ticks)) {
    if (sent[id]?.mark === tick.mark) continue;
    const saved = marks[id] ?? null;
    if (tick.mark !== saved) left[id] = { mark: tick.mark, was: saved };
  }
  return left;
}
