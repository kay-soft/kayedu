/**
 * "You have unsaved changes — switch anyway?" (AA3, D-AA3-6) for a form that
 * keeps no draft. One listener on the document remembers what each form held
 * when the person first touched it; the language toggle compares. Nothing is
 * stored — the values never leave this tab's memory.
 *
 * Left out: a filter (`UrlFilterForm`, `data-url-filter` — its state is the
 * address), a search box (nothing to save), and a form inside a draft scope
 * (`data-draft-scope`), which the draft answers for.
 */
type Seen = { at: string; submitted: boolean };

const seen = new Map<HTMLFormElement, Seen>();

function serialise(form: HTMLFormElement): string {
  const parts: string[] = [];
  for (const [name, value] of new FormData(form).entries()) {
    parts.push(`${name}=${typeof value === "string" ? value : `${value.name}:${value.size}`}`);
  }
  return parts.join("\n");
}

function watched(form: HTMLFormElement): boolean {
  return !form.closest('[data-url-filter], [role="search"], [data-draft-scope]');
}

function touch(event: Event) {
  const form = event.target instanceof Element ? event.target.closest("form") : null;
  if (!form || seen.has(form) || !watched(form)) return;
  seen.set(form, { at: serialise(form), submitted: false });
}

function submitted(event: Event) {
  if (!(event.target instanceof HTMLFormElement)) return;
  const entry = seen.get(event.target);
  if (entry) entry.submitted = true;
}

/** Mounted once, in the root layout (`UnsavedFormsWatcher`). Returns its own undo. */
export function watchForms(): () => void {
  // Pointer as well as focus: Safari does not focus a button on a click.
  document.addEventListener("focusin", touch, true);
  document.addEventListener("pointerdown", touch, true);
  document.addEventListener("submit", submitted, true);
  return () => {
    document.removeEventListener("focusin", touch, true);
    document.removeEventListener("pointerdown", touch, true);
    document.removeEventListener("submit", submitted, true);
    seen.clear();
  };
}

/** A submit succeeded (`useActionFeedback`): what was sent is saved, so it is where the form now starts. */
export function markFormsSaved(): void {
  for (const [form, entry] of seen) {
    if (entry.submitted) seen.delete(form);
  }
}

export function hasUnsavedForm(): boolean {
  for (const [form, entry] of seen) {
    if (!form.isConnected) {
      seen.delete(form);
      continue;
    }
    if (serialise(form) !== entry.at) return true;
  }
  return false;
}
