"use client";

import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { usePathname } from "next/navigation";

import {
  changedFields,
  draftKey,
  mayStore,
  readDraft,
  removeAllDrafts,
  removeDraft,
  sameValue,
  writeDraft,
  type DraftRecord,
} from "@/lib/client/draft-store";
import { hasUnsavedForm } from "@/lib/client/unsaved-forms";

/**
 * Form drafts, the React half (AA3, D-AA3-2; docs/02-architecture.md §8).
 *
 * **Why.** Switching language moves to the same page under the other
 * `/[locale]/`, and Next keys the whole tree on that segment, so every client
 * component is rebuilt. A form inside `<FormDraft form="…">` is rebuilt with
 * what was typed in it.
 *
 * **How a form opts in.** Wrap it (a `DialogLauncher` takes `draft="…"`
 * instead). Inside, every named `Input`, `Textarea`, `Select`, `Combobox`,
 * `DatePicker`, `TimePicker`, `Switch` and `Checkbox` keeps itself; state a
 * component holds on its own says `useDraftState("name", start)` where it said
 * `useState(start)`. A restored value is simply where the state starts, so a
 * field that depends on another (system → grade → subject) needs no ordering.
 *
 * **What is kept.** Only fields that differ from the form's own start, in this
 * tab's `sessionStorage`, for 12 hours; never a password, a code, a file or a
 * payment field (`mayStore`). A draft is removed when the form is sent, when
 * its dialog is closed, and by "Start again" on the note.
 */

type Field = { value: unknown; baseline: unknown };

/** One form on screen. Holds what is typed as it is typed; writes it shortly after, or at once on `flush`. */
class DraftSession {
  private fields = new Map<string, Field>();
  /** Restored values no field has taken yet (a closed section, a dialog still opening). */
  private waiting: Map<string, unknown>;
  /** Typed, never stored. A password is asked for again; losing anything else is asked about first. */
  private unstored = new Map<string, "password" | "other">();
  private left = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private savedListeners = new Set<() => void>();
  private reopen = false;
  private sending = false;
  private over = false;

  constructor(
    private readonly key: string,
    record: DraftRecord | null,
    private readonly dialog: boolean,
  ) {
    this.waiting = new Map(Object.entries(record?.fields ?? {}));
  }

  mount(): () => void {
    this.over = false;
    live.add(this);
    return () => {
      live.delete(this);
      clearTimeout(this.timer);
      // Sent and gone (the action redirected): saved, not lost.
      if (this.sending) this.remove();
      else this.write(false);
      // The form is gone. Its fields' own clean-ups run after this one and say each
      // field "left"; they must not schedule a write that drops those fields from the
      // draft just kept — 400 ms later it removed the draft, and the page in the other
      // language (when it took longer than that to read it) found nothing (AA-FINAL).
      // A remount (React's strict mode) sets this back in mount().
      this.over = true;
    };
  }

  has(name: string): boolean {
    return this.waiting.has(name);
  }

  restored(name: string): unknown {
    return this.waiting.get(name);
  }

  register(name: string, value: unknown, baseline: unknown): void {
    this.left.delete(name);
    this.waiting.delete(name);
    this.fields.set(name, { value, baseline });
    if (!sameValue(value, baseline)) this.schedule();
  }

  update(name: string, value: unknown): void {
    const field = this.fields.get(name);
    if (!field || sameValue(field.value, value)) return;
    field.value = value;
    this.schedule();
  }

  leave(name: string): void {
    this.left.add(name);
    this.schedule();
  }

  typedUnstored(name: string, typed: boolean, password: boolean): void {
    if (typed) this.unstored.set(name, password ? "password" : "other");
    else this.unstored.delete(name);
  }

  /** The language is about to change: store everything now, and open the dialog again after. */
  flush(switching: boolean): void {
    if (switching && this.dialog) this.reopen = true;
    this.write(true);
  }

  /** Whether a switch would lose something this draft cannot keep (a typed code, a chosen file). */
  losesOnSwitch(): boolean {
    return [...this.unstored.values()].includes("other");
  }

  sendingChanged(sending: boolean): void {
    this.sending = sending;
  }

  /** What is on screen is what is saved: the form starts from here now. */
  saved(): void {
    for (const field of this.fields.values()) field.baseline = field.value;
    this.waiting.clear();
    this.unstored.clear();
    this.remove();
    for (const listener of this.savedListeners) listener();
  }

  onSaved(listener: () => void): () => void {
    this.savedListeners.add(listener);
    return () => this.savedListeners.delete(listener);
  }

  /** The dialog was closed, or "Start again" pressed: nothing is kept. */
  discard(): void {
    this.over = true;
    this.remove();
  }

  private schedule(): void {
    if (this.over) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.write(true), 400);
  }

  private write(settled: boolean): void {
    clearTimeout(this.timer);
    if (this.over) return;
    // A field that went away on its own (a section switched off) goes with its
    // value; when the whole form goes, its fields leave with it and are kept.
    if (settled) {
      for (const name of this.left) {
        this.fields.delete(name);
        this.unstored.delete(name);
      }
      this.left.clear();
    }
    writeDraft(
      window.sessionStorage,
      this.key,
      {
        fields: { ...Object.fromEntries(this.waiting), ...changedFields(this.fields) },
        reopen: this.reopen,
        secrets: [...this.unstored.values()].includes("password"),
      },
      Date.now(),
    );
  }

  private remove(): void {
    clearTimeout(this.timer);
    removeDraft(window.sessionStorage, this.key);
  }
}

/** The forms on screen now. The language toggle asks them all. */
const live = new Set<DraftSession>();

/** Writes every draft at once — before a language switch, and when the tab is hidden. */
export function flushDrafts(switching: boolean): void {
  for (const session of live) session.flush(switching);
}

/** Whether switching now would lose something no draft holds (D-AA3-6). */
export function losesTypedData(): boolean {
  return [...live].some((session) => session.losesOnSwitch()) || hasUnsavedForm();
}

/** Signing out: what one person typed does not stay behind them. (A draft is keyed by person anyway.) */
export function clearDrafts(): void {
  for (const session of live) session.discard();
  removeAllDrafts(window.sessionStorage);
}

// ── Scope: whose drafts these are ───────────────────────────────────────────

const OwnerContext = createContext("guest");

/** Set by the shells: the person and the branch they are working in. */
export function DraftOwner({ id, children }: { id: string; children: ReactNode }) {
  return <OwnerContext.Provider value={id}>{children}</OwnerContext.Provider>;
}

function useDraftKey(form: string): string {
  const owner = useContext(OwnerContext);
  const pathname = usePathname();
  // The page the form opened on: it must not move with the address of a page it is leaving.
  const [page] = useState(pathname);
  return draftKey(owner, page, form);
}

const subscribeNothing = () => () => {};
/** False on the server and while hydrating, so a page loaded with a draft hydrates first. */
function useOnClient(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
}

function currentDraft(key: string): DraftRecord | null {
  return readDraft(window.sessionStorage, key, Date.now());
}

// ── The form ────────────────────────────────────────────────────────────────

type DraftForm = {
  session: DraftSession;
  /** This form started from a draft: show the note. */
  restored: boolean;
  /** …and something typed was not kept (a password). */
  askAgain: boolean;
  /** "Start again": the form goes back to its own start. */
  startAgain: () => void;
};

const FormContext = createContext<DraftForm | null>(null);
/** The next `DialogShell` inside is the drafted form itself — not a confirmation opened from it. */
const DialogContext = createContext(false);

/** The draft of the form this component is in, or null when it has none. */
export function useDraftForm(): DraftForm | null {
  return useContext(FormContext);
}

/** For `DialogShell` only: the draft it shows, and a wrapper that keeps a dialog inside it from showing it too. */
export function useDraftDialog(): { draft: DraftForm | null; DraftTaken: typeof DraftTaken } {
  const own = useContext(DialogContext);
  const form = useContext(FormContext);
  return { draft: own ? form : null, DraftTaken };
}

function DraftTaken({ children }: { children: ReactNode }) {
  return <DialogContext.Provider value={false}>{children}</DialogContext.Provider>;
}

export function FormDraft({
  form,
  dialog = false,
  note,
  children,
}: {
  /** Names the form on its page: "new-class", `edit-room-${id}`. Stable across languages. */
  form: string;
  /** Opens again after a language switch (`DialogLauncher`). */
  dialog?: boolean;
  /** What to show above a restored form; a dialog draws its own (`DialogShell`). */
  note?: ReactNode;
  children: ReactNode;
}) {
  const key = useDraftKey(form);
  const onClient = useOnClient();
  const [round, setRound] = useState(0);
  const record = useMemo(() => (onClient && round === 0 ? currentDraft(key) : null), [onClient, key, round]);
  const startAgain = useCallback(() => setRound((current) => current + 1), []);

  return (
    <DraftRound
      // A draft found after hydration rebuilds the form on it; with none, nothing is rebuilt.
      key={`${key}|${round}|${record ? "draft" : "start"}`}
      storageKey={key}
      record={record}
      dialog={dialog}
      note={note}
      onStartAgain={startAgain}
    >
      {children}
    </DraftRound>
  );
}

function DraftRound({
  storageKey,
  record,
  dialog,
  note,
  onStartAgain,
  children,
}: {
  storageKey: string;
  record: DraftRecord | null;
  dialog: boolean;
  note?: ReactNode;
  onStartAgain: () => void;
  children: ReactNode;
}) {
  const [session] = useState(() => new DraftSession(storageKey, record, dialog));
  // Layout, so it is undone before the fields inside undo theirs.
  useLayoutEffect(() => session.mount(), [session]);

  const restored = record !== null && Object.keys(record.fields).length > 0;
  const askAgain = record?.secrets === true;
  const form = useMemo<DraftForm>(
    () => ({
      session,
      restored,
      askAgain,
      startAgain: () => {
        session.discard();
        onStartAgain();
      },
    }),
    [session, restored, askAgain, onStartAgain],
  );

  return (
    <FormContext.Provider value={form}>
      {dialog ? (
        <DialogContext.Provider value>{children}</DialogContext.Provider>
      ) : (
        <div data-draft-scope className="contents">
          {restored && note ? <Fragment key="note">{note}</Fragment> : null}
          {children}
        </div>
      )}
    </FormContext.Provider>
  );
}

/** Whether a dialog's draft asks to be opened again — read once, when its button appears. */
export function useOpenAgainAfterSwitch(form: string | undefined, open: () => void): void {
  const key = useDraftKey(form ?? "");
  useEffect(() => {
    if (!form) return;
    const record = currentDraft(key);
    if (!record?.reopen) return;
    // Once only: the next visit to this page must not open it by itself.
    writeDraft(window.sessionStorage, key, { fields: record.fields, secrets: record.secrets }, record.at);
    open();
  }, [form, key, open]);
}

/**
 * The form was saved and stays on screen: what it shows is where it starts now.
 * `useActionFeedback` says so for every form that toasts its success; a form
 * that answers some other way passes its result here.
 */
export function useDraftSaved(result: unknown): void {
  const session = useContext(FormContext)?.session ?? null;
  useEffect(() => {
    if (result) session?.saved();
  }, [result, session]);
}

// ── The fields ──────────────────────────────────────────────────────────────

/**
 * A field its owner controls and no draft may hold (a list of workbook codes):
 * while something is typed in it, the language toggle asks before it is lost.
 */
export function useUnstoredField(name: string, typed: boolean): void {
  const session = useContext(FormContext)?.session ?? null;
  useEffect(() => {
    session?.typedUnstored(name, typed, false);
    return () => session?.typedUnstored(name, false, false);
  }, [session, name, typed]);
}

/**
 * `useState` that survives a language switch when the component is in a
 * `FormDraft`. `name` is unique in its form; null opts out (a controlled
 * field's owner keeps the value). `revive` rebuilds a stored value that cannot
 * be used as it is (React keys).
 */
export function useDraftState<T>(
  name: string | null,
  start: T | (() => T),
  revive?: (stored: T) => T,
): [T, Dispatch<SetStateAction<T>>] {
  const session = useContext(FormContext)?.session ?? null;
  const [baseline] = useState(start);
  const [value, setValue] = useState<T>(() => {
    if (!session || name === null || !session.has(name)) return baseline;
    const stored = session.restored(name) as T;
    return revive ? revive(stored) : stored;
  });

  useEffect(() => {
    if (!session || name === null) return;
    session.register(name, value, baseline);
    return () => session.leave(name);
    // Registered once per form and name; every later value goes through `update` below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, name]);

  useEffect(() => {
    if (session && name !== null) session.update(name, value);
  }, [session, name, value]);

  return [value, setValue];
}

/** A field's name in its form's draft. React's own generated ids change on every mount, so they cannot name one. */
export function draftName(name: string, id: string | undefined): string {
  return id && !/[:«»]|^_r/.test(id) ? `${name}@${id}` : name;
}

type TextElement = HTMLInputElement | HTMLTextAreaElement;

/**
 * The draft half of an uncontrolled text field (`Input`, `Textarea`): where it
 * starts, and what to call when it changes. Inert outside a `FormDraft`, for a
 * controlled field, and for one with no name.
 */
export function useDraftText({
  name,
  id,
  type,
  controlled,
  defaultValue,
}: {
  name?: string;
  id?: string;
  type?: string;
  controlled: boolean;
  defaultValue: string | number | readonly string[] | undefined;
}): { defaultValue: string | number | readonly string[] | undefined; changed: (element: TextElement) => void } {
  const session = useContext(FormContext)?.session ?? null;
  const tracked = session !== null && Boolean(name) && !controlled && type !== "hidden";
  const stored = tracked && mayStore(name!, type);
  const field = name ? draftName(name, id) : "";
  const baseline = String(defaultValue ?? "");
  const [restored, setRestored] = useState<string | undefined>(() =>
    stored && session!.has(field) ? String(session!.restored(field)) : undefined,
  );

  useEffect(() => {
    if (!stored) return;
    session!.register(field, restored ?? baseline, baseline);
    // Once saved, the field starts from the record again, not from the old draft.
    const stop = session!.onSaved(() => setRestored(undefined));
    return () => {
      stop();
      session!.leave(field);
    };
    // As in useDraftState: registered once, then updated by `changed`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, stored, field]);

  const changed = useCallback(
    (element: TextElement) => {
      if (!tracked) return;
      if (stored) session!.update(field, element.value);
      else session!.typedUnstored(field, element.value !== "", type === "password");
    },
    [session, tracked, stored, field, type],
  );

  return { defaultValue: restored ?? defaultValue, changed };
}
