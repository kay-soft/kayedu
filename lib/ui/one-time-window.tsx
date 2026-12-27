"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useMessages } from "next-intl";

import { DialogShell } from "@/components/shared/dialog-shell";
import { MessageScope } from "@/components/shell/message-scope";
import { useGuardedActionState } from "@/lib/ui/action-feedback";

/**
 * **The one window for a code that is shown once (BUG3, note 15; docs/04
 * §11.22).** A one-time code exists only in its action's answer: the database
 * keeps a hash. It used to be drawn by the button that asked for it — and the
 * same answer redraws the page, where that button may be gone ("New code"
 * replaces the invitation, so its row leaves the list, and the code with it).
 *
 * So the window belongs to no row, card or page: `OneTimeWindowHost` sits
 * beside the page in the root layout, and `useOneTimeAction` opens it with the
 * answer itself, before the page is redrawn. A press beside it does not close
 * it — only Done, the close button or Escape do, and then the code is forgotten.
 *
 * The code is held in this module's memory while the window is open, and
 * nowhere else: no storage, no URL the server sees, no log.
 */
export type OneTimeWindow = { title: string; description: string; doneLabel: string; content: ReactNode };
type Shown = OneTimeWindow & { id: number };

let shown: Shown | null = null;
let lastId = 0;
const listeners = new Set<() => void>();

function set(next: Shown | null) {
  shown = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** As `useGuardedActionState`, for an action whose answer carries a one-time code: `window` says what to show, `onShown` closes what asked for it. */
export function useOneTimeAction<S>(
  action: (state: Awaited<S>, formData: FormData) => S | Promise<S>,
  initialState: Awaited<S>,
  { window: windowOf, onShown }: { window: (answer: Awaited<S>) => OneTimeWindow | null; onShown?: () => void },
) {
  // The host is outside the area's messages, so the content brings its own.
  const messages = useMessages();
  return useGuardedActionState<S>(async (previous, formData) => {
    const answer = await action(previous, formData);
    const next = windowOf(answer);
    if (next) {
      onShown?.();
      set({ ...next, id: ++lastId, content: <MessageScope messages={messages}>{next.content}</MessageScope> });
    }
    return answer;
  }, initialState);
}

/** Rendered once, in the root layout. */
export function OneTimeWindowHost() {
  const current = useSyncExternalStore(subscribe, () => shown, () => null);
  return current ? <Window key={current.id} shown={current} /> : null;
}

/** Long enough for the closing animation (docs/04 §14). */
const FORGET_AFTER_MS = 400;

function Window({ shown: { id, title, description, doneLabel, content } }: { shown: Shown }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // One frame later (Z16): it enters like every dialog, after the one that asked has given the focus back.
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setOpen(false);
        setTimeout(() => shown?.id === id && set(null), FORGET_AFTER_MS);
      }}
      size="narrow"
      keepOnBackdrop
      title={title}
      description={description}
      cancelLabel={doneLabel}
    >
      {content}
    </DialogShell>
  );
}
