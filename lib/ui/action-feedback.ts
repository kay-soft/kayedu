"use client";

import { startTransition, useActionState, useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { notify } from "@/components/ui/toast";
import { useDraftForm } from "@/lib/client/form-draft";
import { markFormsSaved } from "@/lib/client/unsaved-forms";
import { rememberQuestion } from "@/lib/slot-answer";
import {
  channelFor,
  claim,
  deliver,
  deliverTo,
  howSaid,
  isQuestion,
  linkAnswer,
  redirectHref,
  redirectWords,
  sameSubmission,
  type Channel,
  type Speaker,
} from "@/lib/ui/answers";
import { focusFirstError, formJustSent, watchSubmits } from "@/lib/ui/first-error";

/**
 * Every mutation answers (docs/04-design-system.md §14.2).
 *
 * The Server Actions are unchanged — they already return
 * `{ status } | { error } | { fieldErrors }` (docs/02 §7). These hooks are
 * the client half: they make sure a result is never dropped on the floor.
 */

type ResultState = { status?: string | null; error?: string | null } | null | undefined;

/**
 * Says a result **once, as it arrives** (UP1, D-UP1-1): the words are left with
 * the hook that sends the action (`lib/ui/answers.ts`), which says them the
 * moment the answer is back. So it does not matter that the same answer takes
 * away the row, the window or the page that asked.
 *
 * - `success` maps a status to the words, or to `null` when the window turns
 *   into its own result (a code, a receipt).
 * - `error` is for a control with no form to say it in (a row's Deactivate). A
 *   form shows its error beside the button with `<AnswerMessage answer={state}>`,
 *   which raises the same words as a toast, and passes no `error` here.
 * - `redirected` is for an action that ends on another page (Create, Delete).
 */
export function useActionFeedback<S extends ResultState>(
  state: S,
  {
    success,
    error,
    redirected,
  }: {
    success?: string | ((status: string, state: NonNullable<S>) => string | null);
    error?: (key: string, state: NonNullable<S>) => string | null;
    redirected?: string | ((href: string) => string | null);
  },
) {
  const seen = useRef<S | null>(state);
  const [speaker] = useState<Speaker>(() => ({ mounted: false, speak: () => null, redirected: () => null }));
  // AA3: a saved form has nothing unsent — its draft starts over from here.
  const draft = useDraftForm()?.session ?? null;

  // The words of this render, for an answer that arrives after it.
  useEffect(() => {
    const words: Pick<Speaker, "speak" | "redirected"> = {
      speak: (answer) => {
        const result = answer as NonNullable<S>;
        if (result.status && success) {
          const message = typeof success === "string" ? success : success(result.status, result);
          return message ? { kind: "success", message } : null;
        }
        const message = result.error && error ? error(result.error, result) : null;
        return message ? { kind: "error", message } : null;
      },
      redirected: (href) => (typeof redirected === "string" ? redirected : (redirected?.(href) ?? null)),
    };
    Object.assign(speaker, words);
  }, [speaker, success, error, redirected]);

  const channel = channelFor(state);
  useEffect(() => {
    if (!channel) return;
    // Added again after a remount: it is then the newest.
    channel.delete(speaker);
    channel.add(speaker);
    Object.assign(speaker, { mounted: true });
    return () => void Object.assign(speaker, { mounted: false });
  }, [channel, speaker]);

  useEffect(() => {
    if (!state || state === seen.current) return;
    seen.current = state;
    // Already said when it arrived, unless this state is no hook's own answer.
    deliver(state, [speaker], notify);
    if (state.status && howSaid(state) === "success") {
      draft?.saved();
      markFormsSaved();
    }
  }, [state, speaker, draft]);
}

/**
 * A control that leaves the page with its own answer (GO3): the action and its
 * words in one call. Since UP1 every `useActionFeedback` survives that.
 */
export function useDepartingActionState<S extends ResultState>(
  action: (state: Awaited<S>, formData: FormData) => S | Promise<S>,
  initialState: Awaited<S>,
  { success, error }: { success: (status: string) => string | null; error: (key: string) => string | null },
) {
  const result = useGuardedActionState<S>(action, initialState);
  useActionFeedback<ResultState>(result[0], { success, error });
  return result;
}

/** True for a fetch that never reached the server (offline, DNS, reset). */
function isNetworkFailure(cause: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return cause instanceof TypeError && /fetch|network|load failed/i.test(cause.message);
}

/**
 * `useActionState`, plus what an action cannot do itself (docs/04 §14.2):
 *
 * - **A request that never arrives** is an error toast with **Retry**, which
 *   re-submits the same `FormData`; the state is left as it was, so the form
 *   keeps everything typed. Anything else — Next's own `redirect()` and
 *   `notFound()` included — is re-thrown untouched.
 * - **The answer is said as it arrives** (UP1), by `useActionFeedback`'s words.
 * - **The same form pressed twice is sent once** (UP1): while an answer is out, a
 *   second submission with the same fields is dropped.
 * - **A field that is wrong gets the focus** (UP1), in the form that was sent.
 * - **A refusal is never silent** (UP1): one that is drawn as more than a line (a
 *   list of clashes to agree to) is said in general words, and comes into view.
 */
export function useGuardedActionState<S>(
  action: (state: Awaited<S>, formData: FormData) => S | Promise<S>,
  initialState: Awaited<S>,
) {
  const t = useTranslations("Shared");
  const dispatchRef = useRef<(formData: FormData) => void>(() => {});
  /** The last submission still out, and the form it came from. */
  const out = useRef<FormData | null>(null);
  const sentFrom = useRef<HTMLFormElement | null>(null);
  // AA3: a form that leaves while its action is still out was sent (the action
  // redirected), so its draft goes; one that gets an answer back is still here.
  const draft = useDraftForm()?.session ?? null;
  // Its own first state, so what says its answers finds this hook and no other.
  const [{ channel, first }] = useState(() => {
    const own: Channel = new Set();
    const start = typeof initialState === "object" && initialState !== null ? { ...initialState } : initialState;
    linkAnswer(start, own);
    return { channel: own, first: start };
  });

  const [state, send, pending] = useActionState<S, FormData>(async (previous, formData) => {
    draft?.sendingChanged(true);
    try {
      const answer = await action(previous, formData);
      // BUG2: which day, time, room and teacher it answers (`lib/slot-answer.ts`).
      rememberQuestion(answer, formData);
      draft?.sendingChanged(false);
      linkAnswer(answer, channel);
      deliverTo(channel, answer, notify);
      return answer;
    } catch (cause) {
      const href = redirectHref(cause);
      const words = href === null ? null : redirectWords(channel, href);
      if (words) notify("success", words);
      if (!isNetworkFailure(cause)) throw cause;
      draft?.sendingChanged(false);
      notify("error", t("toast.networkError"), {
        action: {
          label: t("toast.retry"),
          onClick: () => startTransition(() => dispatchRef.current(formData)),
        },
      });
      return previous;
    } finally {
      if (out.current === formData) out.current = null;
    }
  }, first);

  const dispatch = useCallback(
    (formData: FormData) => {
      if (out.current && sameSubmission(out.current, formData)) return;
      out.current = formData;
      sentFrom.current = formJustSent();
      send(formData);
    },
    [send],
  );

  useEffect(() => {
    watchSubmits();
    dispatchRef.current = dispatch;
  }, [dispatch]);

  // The server refused a field: after the errors are drawn, the first one has the focus.
  useEffect(() => {
    const fieldErrors = fieldErrorsOf(state);
    if (fieldErrors === 0) return;
    const form = sentFrom.current;
    const frame = requestAnimationFrame(() => {
      if (form?.isConnected && focusFirstError(form)) return;
      // Its window is closed, or the field is not on the page: never nothing.
      if (howSaid(state) === null) notify("error", t("errorSummary.title", { count: fieldErrors }));
    });
    return () => cancelAnimationFrame(frame);
  }, [state, t]);

  // Refused, and nobody said it: it is drawn on the page as more than a line.
  useEffect(() => {
    if (typeof state !== "object" || state === null || !("error" in state) || !state.error) return;
    if (fieldErrorsOf(state) > 0 || isQuestion(state)) return;
    const form = sentFrom.current;
    // After the page has drawn it, and after the lines that say themselves.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (!claim(state, "error")) return;
        notify("error", t("toast.notSaved"));
        if (form?.isConnected) form.querySelector("[data-slot-conflicts], [role=alert]")?.scrollIntoView({ block: "nearest" });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [state, t]);

  return [state, dispatch, pending] as const;
}

/** How many fields an answer refuses. */
function fieldErrorsOf(state: unknown): number {
  if (typeof state !== "object" || state === null || !("fieldErrors" in state)) return 0;
  const errors = state.fieldErrors;
  return typeof errors === "object" && errors !== null ? Object.keys(errors).length : 0;
}
