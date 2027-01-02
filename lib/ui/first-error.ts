/**
 * After a refusal the view moves to the first field that is wrong, and it has the
 * focus (UP1, D-UP1-1; docs/04 §14.2). One helper for the client's own check
 * (`useClientValidation`) and for the server's answer (`useGuardedActionState`).
 */
const INVALID = '[aria-invalid="true"], [data-field-error]';
const FOCUSABLE = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** False when the form shows no field as wrong: the caller then says it another way. */
export function focusFirstError(form: HTMLElement): boolean {
  const first = form.querySelector<HTMLElement>(INVALID);
  if (!first) return false;
  // A section that is folded away opens: nobody can correct what they cannot see.
  for (let parent = first.parentElement; parent && parent !== form; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  const control = first.matches(FOCUSABLE) ? first : (first.querySelector<HTMLElement>(FOCUSABLE) ?? besideText(first));
  control?.focus({ preventScroll: true });
  (control ?? first).scrollIntoView({ block: "center" });
  return true;
}

/** An error's text with no marked control: the control it sits with. */
function besideText(text: HTMLElement): HTMLElement | null {
  for (let parent = text.parentElement, steps = 0; parent && steps < 3; parent = parent.parentElement, steps += 1) {
    const control = parent.querySelector<HTMLElement>(FOCUSABLE);
    if (control) return control;
  }
  return null;
}

let lastSubmit: { form: HTMLFormElement; at: number } | null = null;
let listening = false;

/** Remembers which form was sent last, so that an answer finds the form it is about. */
export function watchSubmits(): void {
  if (listening || typeof document === "undefined") return;
  listening = true;
  document.addEventListener(
    "submit",
    (event) => {
      if (event.target instanceof HTMLFormElement) lastSubmit = { form: event.target, at: performance.now() };
    },
    true,
  );
}

/** The form that was sent just now, or null when the action came from a plain button. */
export function formJustSent(): HTMLFormElement | null {
  return lastSubmit && performance.now() - lastSubmit.at < 1000 ? lastSubmit.form : null;
}
