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
  RESTORE_MARKER_MS,
  changedFields,
  draftKey,
  mayStore,
  pathWithoutLocale,
  readDraft,
  removeAllDrafts,
  removeDraft,
  takeRestoreMarker,
  writeDraft,
  writeRestoreMarker,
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
 * **What is kept, and for how long (AA14, A4, D-AA14-24).** Only fields that
 * differ from the form's own start; never a password, a code, a file or a
 * payment field (`mayStore`). A draft exists **only across a language switch**:
 * the toggle writes it (to this tab's `sessionStorage`) with a one-time marker
 * naming the page, and only the page reached with that marker is given it back.
 * On any other arrival — a link, a reload, the back button — the form starts
 * empty and whatever was stored for it is removed; leaving a form by navigation
 * removes its draft at once. (The theme toggle rebuilds nothing, so it needs no
 * marker.)
 */

type Field = { value: unknown; baseline: unknown };

/** One form on screen. Holds what is typed as it is typed; writes it only when the language is switched. */
class DraftSession {
  private fields = new Map<string, Field>();
  /** Restored values no field has taken yet (a closed section, a dialog still opening). */
  private waiting: Map<string, unknown>;
  /** Typed, never stored. A password is asked for again; losing anything else is asked about first. */
  private unstored = new Map<string, "password" | "other">();
  private left = new Set<string>();
  /** The language toggle was pressed and the page is being rebuilt — until this moment (epoch ms). */
  private switchingUntil = 0;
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
      // Rebuilt in the other language: keep the last thing typed. Sent and gone
      // (the action redirected), or left by navigation: nothing is kept (A4).
      if (!this.sending && Date.now() < this.switchingUntil) this.write(false);
      else this.remove();
      // The form is gone; its fields' own clean-ups run after this one. A remount
      // (React's strict mode) sets this back in mount().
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
  }

  update(name: string, value: unknown): void {
    const field = this.fields.get(name);
    if (field) field.value = value;
  }

  leave(name: string): void {
    this.left.add(name);
  }

  typedUnstored(name: string, typed: boolean, password: boolean): void {
    if (typed) this.unstored.set(name, password ? "password" : "other");
    else this.unstored.delete(name);
  }

  /** The language is about to change: store everything now, and open the dialog again after. */
  flush(): void {
    this.switchingUntil = Date.now() + RESTORE_MARKER_MS;
    this.reopen = this.dialog;
    this.write(true);
  }

  /** Whether a switch would lose something this draft cannot keep (a typed code, a chosen file). */
  losesOnSwitch(): boolean {
    return [...this.unstored.values()].includes("other");
  }

  /** Whether anything on screen differs from where the form started, a password and a code too. */
  holdsTyping(): boolean {
    return this.unstored.size > 0 || Object.keys(changedFields(this.fields)).length > 0;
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

  private write(settled: boolean): void {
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
    removeDraft(window.sessionStorage, this.key);
  }
}

/** The forms on screen now. The language toggle asks them all. */
const live = new Set<DraftSession>();

/** The language toggle, just before the page is rebuilt: every form's draft, and the marker that lets this page have them back. */
export function keepDraftsAcrossSwitch(): void {
  for (const session of live) session.flush();
  if (live.size > 0) writeRestoreMarker(window.sessionStorage, window.location.pathname, Date.now());
}

/** The page this tab last reached by the toggle, while it is still on it. A dialog opens a moment after its page. */
let switchedTo: string | null = null;

/** Whether the page now showing was reached by the language toggle. */
function reachedBySwitch(pathname: string): boolean {
  switchedTo = takeRestoreMarker(window.sessionStorage, Date.now()) ?? switchedTo;
  return switchedTo !== null && switchedTo === pathWithoutLocale(pathname);
}

/** Told every address the tab shows (`UnsavedFormsWatcher`): moving on ends the switch, also on a page with no form. */
export function arrivedAt(pathname: string): void {
  if (!reachedBySwitch(pathname)) switchedTo = null;
}

/** Whether switching now would lose something no draft holds (D-AA3-6). */
export function losesTypedData(): boolean {
  return [...live].some((session) => session.losesOnSwitch()) || hasUnsavedForm();
}

/** Whether leaving this part of the page now would lose anything typed (BUG9): a draft is kept for a language switch only. */
export function hasTypedData(): boolean {
  return [...live].some((session) => session.holdsTyping()) || hasUnsavedForm();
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

function useDraftKey(form: string): { key: string; page: string } {
  const owner = useContext(OwnerContext);
  const pathname = usePathname();
  // The page the form opened on: it must not move with the address of a page it is leaving.
  const [page] = useState(pathname);
  return { key: draftKey(owner, page, form), page };
}

const subscribeNothing = () => () => {};
/** False on the server and while hydrating, so a page loaded with a draft hydrates first. */
export function useOnClient(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
}

/** Whose tab this is: the person and the branch they are working in (`DraftOwner`). */
export function useDraftOwner(): string {
  return useContext(OwnerContext);
}

/** The form's draft on a page reached by the toggle; on any other arrival it is removed (A4). */
function currentDraft({ key, page }: { key: string; page: string }): DraftRecord | null {
  if (reachedBySwitch(page)) return readDraft(window.sessionStorage, key);
  removeDraft(window.sessionStorage, key);
  return null;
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
  const { key, page } = useDraftKey(form);
  const onClient = useOnClient();
  const [round, setRound] = useState(0);
  const record = useMemo(() => (onClient && round === 0 ? currentDraft({ key, page }) : null), [onClient, key, page, round]);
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
  const { key, page } = useDraftKey(form ?? "");
  useEffect(() => {
    if (!form) return;
    const record = currentDraft({ key, page });
    if (!record?.reopen) return;
    // Once only: the next visit to this page must not open it by itself.
    writeDraft(window.sessionStorage, key, { fields: record.fields, secrets: record.secrets }, record.at);
    open();
  }, [form, key, page, open]);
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

/**
 * What a form was opened with (BUG3: the text of a search that found nobody).
 * It is the form's own start, so it would not be stored as typed; this keeps
 * it, and the form rebuilt in the other language starts from it too.
 */
export function useDraftSeed<T extends object>(name: string, start: T): T {
  const session = useContext(FormContext)?.session ?? null;
  const [seed] = useState<T>(() => (session?.has(name) ? (session.restored(name) as T) : start));
  useEffect(() => {
    if (!session || Object.keys(seed).length === 0) return;
    session.register(name, seed, null);
    return () => session.leave(name);
  }, [session, name, seed]);
  return seed;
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
