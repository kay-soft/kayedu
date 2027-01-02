/**
 * **One answer, said once, wherever the button went (UP1, D-UP1-1; docs/04 §14.2).**
 *
 * A Server Action's answer redraws the page it came from, and the row, window or
 * page that asked may be gone in that same redraw. What says the result must
 * therefore not wait for a render: the hook that sent the action
 * (`useGuardedActionState`) says it the moment the answer arrives, with the words
 * that `useActionFeedback` left here, and whoever is drawn later sees that it was
 * said.
 *
 * Pure: no React, no page. `scripts/lib/up1-feedback-cases.ts` runs it.
 */
export type Said = "success" | "error";

/** What one `useActionFeedback` says about an answer: a toast's kind and words, or nothing. */
export type Speaker = {
  /** Still on the page. One that left speaks only when nobody else is there. */
  mounted: boolean;
  speak: (answer: object) => { kind: Said; message: string } | null;
  /** The action ended in a redirect instead of an answer: the words, or null. */
  redirected: (href: string) => string | null;
};

/** One action hook's speakers, oldest first. */
export type Channel = Set<Speaker>;

const channelOf = new WeakMap<object, Channel>();
/** When each state came, as a count: what several buttons beside each other answered last. */
const order = new WeakMap<object, number>();
let arrived = 0;
const delivered = new WeakSet<object>();
const said = new WeakMap<object, Said>();

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** Ties a state (the first one, or an answer) to the hook it belongs to. */
export function linkAnswer(state: unknown, channel: Channel): void {
  if (!isObject(state)) return;
  channelOf.set(state, channel);
  order.set(state, (arrived += 1));
}

/**
 * Of several actions' states, the one that came last: a row with Approve and
 * Decline shows what the last press was told, and a later success clears an
 * older refusal.
 */
export function newestAnswer<S extends object>(...states: [S, ...S[]]): S {
  return states.reduce((newest, state) => ((order.get(state) ?? 0) > (order.get(newest) ?? 0) ? state : newest));
}

export function channelFor(state: unknown): Channel | null {
  return isObject(state) ? (channelOf.get(state) ?? null) : null;
}

/** Who speaks for a channel: everyone still on the page, or the last one that was. */
function speakersOf(channel: Channel): Speaker[] {
  const all = [...channel];
  const here = all.filter((speaker) => speaker.mounted);
  return here.length > 0 ? here : all.slice(-1);
}

/** Says an answer now, unless it was said. True when this call said something. */
export function deliver(answer: unknown, speakers: Iterable<Speaker>, toast: (kind: Said, message: string) => void): boolean {
  if (!isObject(answer) || delivered.has(answer)) return false;
  let spoke = false;
  for (const speaker of speakers) {
    delivered.add(answer);
    const words = speaker.speak(answer);
    if (!words || !claim(answer, words.kind)) continue;
    toast(words.kind, words.message);
    spoke = true;
  }
  return spoke;
}

export function deliverTo(channel: Channel, answer: unknown, toast: (kind: Said, message: string) => void): boolean {
  return deliver(answer, speakersOf(channel), toast);
}

/** The words for an action that ended in a redirect; the page that asked is about to go. */
export function redirectWords(channel: Channel, href: string): string | null {
  for (const speaker of speakersOf(channel)) {
    const words = speaker.redirected(href);
    if (words) return words;
  }
  return null;
}

/** Takes the right to say an answer: false when somebody already did. */
export function claim(answer: unknown, kind: Said): boolean {
  if (!isObject(answer) || said.has(answer)) return false;
  said.set(answer, kind);
  return true;
}

/** How an answer was said, if it was. */
export function howSaid(answer: unknown): Said | null {
  return isObject(answer) ? (said.get(answer) ?? null) : null;
}

/** What an answer carries when it is a question for the person, asked in a window of its own. */
const QUESTIONS = ["gradeWarning", "samePerson", "entryWarning", "match", "otherStudy", "study", "number", "sameNames"] as const;

/** Refused only until the person answers what the window asks: it is not said as an error. */
export function isQuestion(answer: unknown): boolean {
  if (!isObject(answer)) return false;
  if ("error" in answer && answer.error === "joiningNeedsConfirmation") return true;
  return QUESTIONS.some((key) => key in answer && Boolean((answer as Record<string, unknown>)[key]));
}

/** Where a `redirect()` inside an action leads, or null for any other failure. */
export function redirectHref(cause: unknown): string | null {
  const digest = isObject(cause) && "digest" in cause ? cause.digest : null;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT;")) return null;
  // NEXT_REDIRECT;<push or replace>;<address>;<status>; and an address may hold a semicolon.
  const parts = digest.split(";");
  return parts.slice(2, -2).join(";") || null;
}

/** The same form, pressed twice: every field the same, in the same order. */
export function sameSubmission(one: FormData, other: FormData): boolean {
  const a = [...one.entries()];
  const b = [...other.entries()];
  return a.length === b.length && a.every(([name, value], index) => name === b[index][0] && value === b[index][1]);
}
