/**
 * Form drafts (AA3, D-AA3-2; docs/02-architecture.md §8 "Switching language
 * keeps what was typed"): what someone typed and has not sent yet, kept in this
 * tab's `sessionStorage` so the page can be rebuilt in the other language
 * without losing it.
 *
 * Pure and free of imports: the React half is `lib/client/form-draft.tsx`, and
 * `check:design` runs these rules directly.
 */

/** Everything this module writes starts with it — and nothing else does. */
export const DRAFT_PREFIX = "kayedu:draft:";

/**
 * AA14 (A4, D-AA14-24) — the one-time marker the language toggle leaves before
 * it switches: which page, and until when. **A draft is given back only to a
 * page reached with it**; on any other arrival — a link, a reload, Back — the
 * draft is removed and the form starts empty.
 */
export const RESTORE_MARKER = "kayedu_draft_restore";
export const RESTORE_MARKER_MS = 30 * 1000;

export type DraftRecord = {
  v: 1;
  /** When it was written (epoch ms). */
  at: number;
  fields: Record<string, unknown>;
  /** The form is a dialog that was open when the language was switched: open it again. */
  reopen?: true;
  /** Something typed is never stored (a password): the note asks for it again. */
  secrets?: true;
};

/** The part of `Storage` used here, so a gate can pass its own. */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** "/ar/students" and "/en/students" are one page; so is the page with or without its query. */
export function pathWithoutLocale(pathname: string): string {
  const path = pathname.replace(/^\/(?:ar|en)(?=\/|$)/, "");
  return path === "" ? "/" : path;
}

/**
 * `scope` is the person and the branch they are working in, so a draft typed at
 * one branch is never offered at another, nor to the next person on the same tab.
 */
export function draftKey(scope: string, pathname: string, form: string): string {
  return `${DRAFT_PREFIX}${scope}|${pathWithoutLocale(pathname)}|${form}`;
}

/** Field names whose value never reaches storage: a password, a code or token, a payment. */
const NEVER_STORED = [
  /password|passcode|secret|token|otp/i,
  /(?:^|[a-z._-])codes?$/i,
  /^(?:payment|refund|discount|card(?:Number|Holder|Cvc))/i,
];

/** Whether a field may be stored, by its input type and its posted name. */
export function mayStore(name: string, type?: string): boolean {
  if (type === "password" || type === "file" || type === "hidden") return false;
  return !NEVER_STORED.some((pattern) => pattern.test(name));
}

/** Left by the toggle just before the page is rebuilt in the other language. */
export function writeRestoreMarker(storage: DraftStorage, pathname: string, now: number): void {
  try {
    storage.setItem(RESTORE_MARKER, JSON.stringify({ path: pathWithoutLocale(pathname), until: now + RESTORE_MARKER_MS }));
  } catch {
    // Blocked storage: the form starts empty after the switch.
  }
}

/** Takes the marker away — it counts once — and says which page it was for; null when there is none, or it is too old. */
export function takeRestoreMarker(storage: DraftStorage, now: number): string | null {
  try {
    const raw = storage.getItem(RESTORE_MARKER);
    if (raw === null) return null;
    storage.removeItem(RESTORE_MARKER);
    const marker = JSON.parse(raw) as { path?: unknown; until?: unknown };
    const holds = typeof marker?.path === "string" && typeof marker.until === "number" && now < marker.until && marker.until <= now + RESTORE_MARKER_MS;
    return holds ? (marker.path as string) : null;
  } catch {
    return null;
  }
}

export function readDraft(storage: DraftStorage, key: string): DraftRecord | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const record = JSON.parse(raw) as DraftRecord;
    const usable =
      record?.v === 1 &&
      typeof record.at === "number" &&
      typeof record.fields === "object" &&
      record.fields !== null;
    if (!usable) {
      storage.removeItem(key);
      return null;
    }
    return record;
  } catch {
    // Blocked storage, or a value that is not ours: there is simply no draft.
    return null;
  }
}

/** Writes the draft, or removes it when nothing differs from the form's own start. */
export function writeDraft(
  storage: DraftStorage,
  key: string,
  draft: { fields: Record<string, unknown>; reopen?: boolean; secrets?: boolean },
  now: number,
): void {
  try {
    if (Object.keys(draft.fields).length === 0 && !draft.reopen) {
      storage.removeItem(key);
      return;
    }
    const record: DraftRecord = {
      v: 1,
      at: now,
      fields: draft.fields,
      ...(draft.reopen ? { reopen: true } : {}),
      ...(draft.secrets ? { secrets: true } : {}),
    };
    storage.setItem(key, JSON.stringify(record));
  } catch {
    // Full or blocked storage: the form still works, it just has no draft.
  }
}

export function removeDraft(storage: DraftStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to remove where storage is blocked.
  }
}

/** Every draft of this tab, and the marker — on sign-out, so nothing typed outlives the person. */
export function removeAllDrafts(storage: DraftStorage): void {
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
    storage.removeItem(RESTORE_MARKER);
  } catch {
    // As above.
  }
}

/** Two values are the same when they store the same. */
export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** The fields that differ from where the form started — the only ones a draft holds. */
export function changedFields(entries: Iterable<[string, { value: unknown; baseline: unknown }]>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [name, entry] of entries) {
    // JSON drops `undefined`; a field cleared to it would come back as it started.
    if (!sameValue(entry.value, entry.baseline)) fields[name] = entry.value === undefined ? null : entry.value;
  }
  return fields;
}
