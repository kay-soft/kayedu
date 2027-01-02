"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Clock, ListChecks, RefreshCw, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  attemptHeartbeatAction,
  saveAnswerAction,
  submitAttemptAction,
} from "@/app/[locale]/(student)/student/assessments/actions";
import { notify } from "@/components/ui/toast";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogShell } from "@/components/shared/dialog-shell";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
// The one word counter (lib/word-count.ts) — the student files never import the assessment modules (D-W11).
import { ESSAY_MAX_CHARS, countWords } from "@/lib/word-count";
import type { StudentTaking } from "@/lib/db/assessment-attempts";
import { formatNumber, formatTwoDigits } from "@/lib/format";
import { logBestEffort } from "@/lib/log";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

type SaveState = "idle" | "saving" | "saved" | "failed";
/** One answer waiting to be sent: a pick (null clears it), or an essay's whole text (AA11). */
type Queued = { kind: "option"; optionId: string | null } | { kind: "text"; text: string };

/** AA11: an essay is saved this long after the student stops typing (and at once on leaving the box). */
const ESSAY_SAVE_DELAY_MS = 1_200;

/**
 * The taking screen (W3a; BUG7, note 35; docs/04 §11.34): one question at a time
 * between two bars that never move. At the top the time, the question's number,
 * how many are answered and the saved indicator; at the **bottom of the screen**
 * Previous, the list of questions and Next. From `lg` the list stands beside the
 * question. The last step is its own screen: what is answered, what is not, then
 * Submit and its confirmation.
 *
 * The screen is at least as tall as the window, which is what keeps the bottom bar
 * at the bottom: it is `sticky`, so on a short question it used to stop under the
 * question, in the middle of the screen.
 *
 * Nothing here decides anything. It receives the student shape only (rule 11).
 * The countdown is `endsAtMs − serverNowMs` from the server, run on a monotonic
 * clock, so the device's clock never moves it (D-W09), and every answer of the
 * server re-anchors it. When it ends the client submits, but the server is
 * authoritative regardless. A one-sitting exam also sends a heartbeat and a beacon when the page closes; a reload counts as closing, because
 * a browser cannot tell the two apart.
 */
export function AssessmentTaker({
  title,
  oneSitting,
  timed,
  heartbeatSeconds,
  taking,
}: {
  title: string;
  oneSitting: boolean;
  timed: boolean;
  heartbeatSeconds: number;
  taking: StudentTaking;
}) {
  const t = useTranslations("StudentAssessments.take");
  const tErrors = useTranslations("StudentAssessments.errors");
  const tToast = useTranslations("Toasts");
  const locale = useLocale();
  const router = useRouter();
  const { attemptId, questions } = taking;

  const [answers, setAnswers] = useState<Record<string, string | null>>(taking.answers);
  // AA11 (D-AA11-6): each essay's text as typed, and which are over the limit (not sent).
  const [texts, setTexts] = useState<Record<string, string>>(taking.texts);
  const [overLimit, setOverLimit] = useState<Record<string, boolean>>({});
  const essayTimer = useRef<number | undefined>(undefined);
  const [index, setIndex] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [save, setSave] = useState<SaveState>("idle");
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refusal, setRefusal] = useState<{ key: string } | null>(null);
  const [leftMs, setLeftMs] = useState(taking.clock.endsAtMs - taking.clock.serverNowMs);

  const done = useRef(false);
  const queue = useRef(new Map<string, Queued>());
  const draining = useRef<Promise<boolean> | null>(null);
  const anchor = useRef({ leftMs: taking.clock.endsAtMs - taking.clock.serverNowMs, at: 0 });
  // BUG7: the screen itself — the list of questions as a sheet, and the bars' places.
  const [listOpen, setListOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);

  /** The attempt is over (the server said so, or the submit went through): show the result. */
  const finish = useCallback(() => {
    done.current = true;
    router.refresh();
  }, [router]);

  /** Sends the queued answers in order. True when nothing is left unsaved. */
  const drain = useCallback((): Promise<boolean> => {
    if (draining.current) return draining.current;
    const run = (async () => {
      if (queue.current.size === 0) return true;
      setSave("saving");
      try {
        while (queue.current.size > 0) {
          const [questionId, item] = queue.current.entries().next().value as [string, Queued];
          const result = await saveAnswerAction(attemptId, questionId, item.kind === "text" ? { text: item.text } : item.optionId);
          if (!result.ok && result.error === "submitted") {
            finish();
            return false;
          }
          // AA11: the server counted more words than the limit — this text is not saved; the last saved one stands.
          if (!result.ok && (result.error === "tooManyWords" || result.error === "tooLong")) {
            setOverLimit((current) => ({ ...current, [questionId]: true }));
            if (queue.current.get(questionId) === item) queue.current.delete(questionId);
            continue;
          }
          if (!result.ok && result.error !== "invalidOption" && result.error !== "notFound") {
            setSave("failed");
            return false;
          }
          if (queue.current.get(questionId) === item) queue.current.delete(questionId);
        }
        setSave("saved");
        return true;
      } catch {
        setSave("failed");
        return false;
      }
    })();
    draining.current = run;
    void run.finally(() => {
      draining.current = null;
    });
    return run;
  }, [attemptId, finish]);

  /** `force`: the countdown ended, so what was saved is submitted either way. */
  const submit = useCallback(async (force = false) => {
    if (done.current) return;
    setSubmitting(true);
    setRefusal(null);
    const saved = await drain();
    if (done.current) return;
    if (!saved && !force) {
      setRefusal({ key: "network" });
      setSubmitting(false);
      return;
    }
    try {
      const result = await submitAttemptAction(locale, attemptId);
      if (result.ok) {
        notify("success", tToast("examSubmitted"));
        finish();
        return;
      }
      setRefusal({ key: result.error });
    } catch {
      setRefusal({ key: "network" });
    }
    setSubmitting(false);
  }, [attemptId, drain, finish, locale, tToast]);

  const reanchor = useCallback((clock: { endsAtMs: number; serverNowMs: number }) => {
    anchor.current = { leftMs: clock.endsAtMs - clock.serverNowMs, at: performance.now() };
  }, []);

  const beat = useCallback(async () => {
    if (done.current) return;
    try {
      const result = await attemptHeartbeatAction(attemptId);
      if (result.ok) reanchor(result as { endsAtMs: number; serverNowMs: number });
      else if (result.error === "submitted") finish();
    } catch (cause) {
      // Nothing to show the student: the next heartbeat, or the grace, covers it.
      logBestEffort("assessment heartbeat")(cause);
    }
  }, [attemptId, finish, reanchor]);

  // The countdown: a monotonic clock from the server's remaining time.
  useEffect(() => {
    anchor.current = { leftMs: taking.clock.endsAtMs - taking.clock.serverNowMs, at: performance.now() };
    let expired = false;
    const tick = () => {
      const left = anchor.current.leftMs - (performance.now() - anchor.current.at);
      setLeftMs(Math.max(0, left));
      if (left <= 0 && !expired && !done.current) {
        expired = true;
        void submit(true);
      }
    };
    const timer = window.setInterval(tick, 1_000);
    return () => window.clearInterval(timer);
  }, [submit, taking.clock.endsAtMs, taking.clock.serverNowMs]);

  // Coming back to the tab asks the server for the time again: timers sleep in the background.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void beat();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [beat]);

  // Saving again as soon as the connection returns.
  useEffect(() => {
    const onOnline = () => void drain();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [drain]);

  // One sitting: the heartbeat, the warning and the beacon (D-W02, D-W31).
  useEffect(() => {
    if (!oneSitting) return;
    const heartbeat = window.setInterval(() => void beat(), heartbeatSeconds * 1_000);
    const warn = (event: BeforeUnloadEvent) => {
      if (done.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const close = (event: PageTransitionEvent) => {
      if (event.persisted || done.current) return;
      navigator.sendBeacon(ROUTES.assessmentAttemptClose(attemptId));
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", close);
    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", close);
    };
  }, [attemptId, beat, heartbeatSeconds, oneSitting]);

  const choose = (questionId: string, optionId: string | null) => {
    setAnswers((current) => ({ ...current, [questionId]: optionId }));
    queue.current.delete(questionId);
    queue.current.set(questionId, { kind: "option", optionId });
    void drain();
  };

  // AA11 (D-AA11-6): an essay autosaves like a pick, a moment after typing stops.
  // Over the limit it is not sent at all; the server counts again either way.
  const write = (questionId: string, text: string) => {
    setTexts((current) => ({ ...current, [questionId]: text }));
    const over = countWords(text) > taking.wordLimit || text.length > ESSAY_MAX_CHARS;
    setOverLimit((current) => ({ ...current, [questionId]: over }));
    queue.current.delete(questionId);
    if (over) return;
    queue.current.set(questionId, { kind: "text", text });
    window.clearTimeout(essayTimer.current);
    essayTimer.current = window.setTimeout(() => void drain(), ESSAY_SAVE_DELAY_MS);
  };
  const flushEssay = () => {
    window.clearTimeout(essayTimer.current);
    void drain();
  };
  useEffect(() => () => window.clearTimeout(essayTimer.current), []);

  // BUG7: a phone's keyboard does not make the page shorter, it slides it up — and
  // the time with it. The header moves down by as much, so it stays in sight.
  useEffect(() => {
    const view = window.visualViewport;
    const bar = header.current;
    if (!view || !bar) return;
    const follow = () => {
      const zoomed = Math.abs(view.scale - 1) > 0.01;
      const slid = zoomed ? 0 : Math.max(0, view.offsetTop - (Number.parseFloat(getComputedStyle(bar).top) || 0));
      bar.style.transform = slid > 0 ? `translateY(${slid}px)` : "";
    };
    follow();
    view.addEventListener("resize", follow);
    view.addEventListener("scroll", follow);
    return () => {
      view.removeEventListener("resize", follow);
      view.removeEventListener("scroll", follow);
    };
  }, []);

  /** Another question, or the last step: shown from its top, never from where the last one was scrolled to. */
  const go = (position: number, review = false) => {
    setIndex(position);
    setReviewing(review);
    setListOpen(false);
    if (!root.current || !header.current) return;
    const top = root.current.getBoundingClientRect().top + window.scrollY - (Number.parseFloat(getComputedStyle(header.current).top) || 0);
    if (window.scrollY > top) window.scrollTo({ top });
  };

  const essayIds = new Set(questions.filter((question) => question.kind === "ESSAY").map((question) => question.id));
  const isAnswered = (questionId: string) =>
    essayIds.has(questionId) ? (texts[questionId] ?? "").trim() !== "" : (answers[questionId] ?? null) !== null;
  const unanswered = questions.filter((question) => !isAnswered(question.id)).length;
  const total = questions.length;
  const answeredCount = total - unanswered;
  const current = questions[Math.min(index, total - 1)];

  const seconds = Math.ceil(leftMs / 1_000);
  const days = Math.floor(seconds / 86_400);
  const clock = [
    days > 0 ? `${formatNumber(days, locale)}${t("daysShort")}` : null,
    [Math.floor((seconds % 86_400) / 3_600), Math.floor((seconds % 3_600) / 60), seconds % 60]
      .map((part) => formatTwoDigits(part, locale))
      .join(":"),
  ]
    .filter(Boolean)
    .join(" ");

  const progress = t("answeredCount", { answered: formatNumber(answeredCount, locale), total: formatNumber(total, locale) });
  const grid = (
    <nav aria-label={t("gridLabel")} className="flex flex-col gap-3">
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-2">
        {questions.map((question, position) => {
          const answered = isAnswered(question.id);
          const here = !reviewing && position === index;
          return (
            <li key={question.id}>
              <button
                type="button"
                aria-current={here ? "step" : undefined}
                aria-label={t(answered ? "gridAnswered" : "gridUnanswered", { n: position + 1 })}
                onClick={() => go(position)}
                className={cn(
                  "relative flex h-11 w-full items-center justify-center rounded-lg border text-sm font-medium tabular-nums text-text-primary transition-ui hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                  answered ? "border-brand bg-brand/10" : "border-dashed border-border-control",
                  here && "ring-2 ring-brand",
                )}
              >
                {formatNumber(position + 1, locale)}
                {answered ? <Check className="absolute end-0.5 top-0.5 size-3 text-brand" aria-hidden /> : null}
              </button>
            </li>
          );
        })}
      </ul>
      {/* What the two looks mean, in words. */}
      <p aria-hidden className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span className="flex size-4 items-center justify-center rounded border border-brand bg-brand/10">
            <Check className="size-3 text-brand" />
          </span>
          {t("legendAnswered")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-4 rounded border border-dashed border-border-control" />
          {t("legendUnanswered")}
        </span>
      </p>
    </nav>
  );

  return (
    <div
      ref={root}
      data-taker
      // As tall as the window under the app bar (its 64px and its line), so the bottom bar is at the bottom.
      className="-mx-4 -my-4 flex min-h-[calc(100dvh-4rem-1px)] flex-col sm:-mx-6 sm:-my-6"
    >
      <header ref={header} className="sticky top-16 z-10 border-b border-border bg-surface shadow-card short:top-0">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-2 sm:px-6 short:py-1">
          <div className="flex min-w-0 flex-col short:flex-row short:items-baseline short:gap-3">
            <h1 dir="auto" className="truncate text-sm font-medium text-text-primary">{title}</h1>
            <p className="shrink-0 text-xs tabular-nums text-text-secondary">
              <span aria-live="polite">{reviewing ? t("review") : t("questionOf", { n: index + 1, total })}</span>
              <span aria-hidden> · </span>
              <span>{progress}</span>
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end short:flex-row-reverse short:items-center short:gap-3">
            <div
              role="timer"
              aria-live="off"
              aria-label={t(timed ? "timeLeft" : "timeUntilDeadline")}
              className={cn(
                "flex items-center gap-1.5 text-base font-semibold tabular-nums text-text-primary",
                seconds <= 300 && "text-warning-fg",
                seconds <= 60 && "text-danger-fg",
              )}
            >
              <span aria-hidden className="text-xs font-normal text-text-secondary max-sm:hidden">
                {t(timed ? "timeLeft" : "timeUntilDeadline")}
              </span>
              <Clock className="size-4" aria-hidden />
              <span dir="ltr">{clock}</span>
            </div>
            <span className="text-xs text-text-secondary" aria-live="polite">
              {save === "saving" ? t("saving") : null}
              {save === "saved" ? t("saved") : null}
            </span>
          </div>
        </div>
        {save === "failed" ? (
          <button
            type="button"
            onClick={() => void drain()}
            className="flex min-h-11 w-full items-center justify-center gap-2 border-t border-danger/30 bg-danger-bg px-4 text-sm font-medium text-danger-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-inset"
          >
            <RefreshCw className="size-4 shrink-0" aria-hidden />
            {t("saveFailed")}
          </button>
        ) : null}
        <div
          role="progressbar"
          aria-label={t("progressLabel")}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={answeredCount}
          aria-valuetext={progress}
          className="h-1 bg-surface-subtle"
        >
          <div className="h-full bg-brand transition-ui" style={{ width: `${total > 0 ? (answeredCount / total) * 100 : 0}%` }} />
        </div>
      </header>

      <div
        className={cn(
          "mx-auto w-full max-w-5xl flex-1 px-4 py-4 sm:px-6",
          !reviewing && "lg:grid lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start lg:gap-6",
        )}
      >
        <div className={cn("mx-auto flex w-full min-w-0 max-w-2xl flex-col gap-4", !reviewing && "lg:mx-0 lg:max-w-none")}>
          {oneSitting ? (
            <FormMessage tone="warning">
              <span className="inline-flex items-center gap-2">
                <TriangleAlert className="size-4 shrink-0" aria-hidden />
                {t("oneSittingReminder")}
              </span>
            </FormMessage>
          ) : null}

          {reviewing ? (
            <Card data-taker-review>
              <CardHeader>
                <CardTitle>{t("reviewTitle")}</CardTitle>
                <CardDescription>{t("notSubmitted")}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4 text-sm">
                <dl className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-border p-3">
                    <dt className="text-xs text-text-secondary">{t("legendAnswered")}</dt>
                    <dd className="text-2xl font-semibold tabular-nums text-text-primary">{formatNumber(answeredCount, locale)}</dd>
                  </div>
                  <div className={cn("rounded-xl border border-border p-3", unanswered > 0 && "border-warning/30 bg-warning-bg")}>
                    <dt className={cn("text-xs text-text-secondary", unanswered > 0 && "text-warning-fg")}>{t("legendUnanswered")}</dt>
                    <dd className={cn("text-2xl font-semibold tabular-nums text-text-primary", unanswered > 0 && "text-warning-fg")}>
                      {formatNumber(unanswered, locale)}
                    </dd>
                  </div>
                </dl>
                <p className="text-text-secondary">{t(unanswered > 0 ? "reviewPick" : "confirmAllAnswered")}</p>
                {grid}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                  <span>{t("questionOf", { n: index + 1, total })}</span>
                  <span>{t("pointsLabel", { count: current.points })}</span>
                </div>
                <p dir="auto" className="whitespace-pre-line break-words text-base font-medium leading-relaxed text-text-primary sm:text-lg">{current.text}</p>
                {current.kind === "ESSAY" ? (
                  <EssayField
                    key={current.id}
                    id={`essay-${current.id}`}
                    label={t("essayLabel", { n: index + 1 })}
                    value={texts[current.id] ?? ""}
                    limit={taking.wordLimit}
                    over={overLimit[current.id] === true}
                    onChange={(text) => write(current.id, text)}
                    onBlur={flushEssay}
                  />
                ) : (
                  <div
                    role="radiogroup"
                    aria-label={t("questionOf", { n: index + 1, total })}
                    // On a phone held sideways the answers stand two by two.
                    className="grid grid-cols-1 gap-2.5 short:sm:grid-cols-2"
                  >
                    {current.options.map((option) => (
                      <label
                        key={option.id}
                        className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-border-control px-4 py-3 transition-ui hover:bg-surface-hover has-[:checked]:border-brand has-[:checked]:bg-brand/5 has-[:checked]:ring-1 has-[:checked]:ring-brand has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand short:min-h-11 short:py-2"
                      >
                        <input
                          type="radio"
                          name={`answer-${current.id}`}
                          checked={answers[current.id] === option.id}
                          onChange={() => choose(current.id, option.id)}
                          className="size-5 shrink-0 accent-brand"
                        />
                        <span dir="auto" className="min-w-0 flex-1 break-words text-base text-text-primary">{option.text}</span>
                      </label>
                    ))}
                  </div>
                )}
                <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-text-muted">{t("autosaves")}</span>
                  {current.kind !== "ESSAY" && isAnswered(current.id) ? (
                    <Button type="button" variant="ghost" onClick={() => choose(current.id, null)}>
                      {t("clearAnswer")}
                    </Button>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {reviewing ? null : (
          <aside className="hidden lg:sticky lg:top-36 lg:block short:lg:top-20">
            <Card>
              <CardHeader>
                <CardTitle>{t("gridLabel")}</CardTitle>
                <CardDescription className="tabular-nums">{progress}</CardDescription>
              </CardHeader>
              <CardContent className="max-h-[calc(100dvh-20rem)] overflow-y-auto overscroll-contain py-1 short:max-h-none">{grid}</CardContent>
            </Card>
          </aside>
        )}
      </div>

      <div
        data-taker-bar
        data-bottom-bar=""
        className="sticky bottom-0 z-10 border-t border-border bg-surface shadow-popover"
      >
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 short:pt-1.5 short:pb-1.5">
          {refusal ? <AnswerMessage answer={refusal}>{tErrors(refusal.key)}</AnswerMessage> : null}
          {reviewing ? (
            <div className="flex items-center justify-between gap-2">
              <Button type="button" variant="outline" onClick={() => go(index)}>
                {t("backToQuestions")}
              </Button>
              <DialogShell
                open={confirming}
                onOpenChange={setConfirming}
                size="narrow"
                trigger={<Button type="button" className="min-w-28" disabled={submitting}>{t("submit")}</Button>}
                title={t("confirmTitle")}
                description={unanswered > 0 ? t("confirmUnanswered", { count: unanswered }) : t("confirmAllAnswered")}
                cancelLabel={t("keepGoing")}
                submitLabel={t("submit")}
                submitPending={submitting}
                formProps={{
                  onSubmit: (event) => {
                    event.preventDefault();
                    setConfirming(false);
                    void submit();
                  },
                }}
              >
                <p className="text-sm text-text-secondary">{t("confirmFinal")}</p>
              </DialogShell>
            </div>
          ) : (
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <Button type="button" variant="outline" className="justify-self-start" disabled={index === 0} onClick={() => go(index - 1)}>
                <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
                {t("previous")}
              </Button>
              <DialogShell
                open={listOpen}
                onOpenChange={setListOpen}
                size="narrow"
                trigger={
                  <Button
                    type="button"
                    variant="ghost"
                    className="px-3 tabular-nums lg:hidden"
                    aria-label={t("openList", { answered: formatNumber(answeredCount, locale), total: formatNumber(total, locale) })}
                  >
                    <ListChecks className="size-4" aria-hidden />
                    <span dir="ltr">{formatNumber(answeredCount, locale)} / {formatNumber(total, locale)}</span>
                  </Button>
                }
                title={t("gridLabel")}
                description={progress}
                cancelLabel={t("closeList")}
              >
                <div className="p-1">{grid}</div>
              </DialogShell>
              {index < total - 1 ? (
                <Button type="button" className="col-start-3 justify-self-end" onClick={() => go(index + 1)}>
                  {t("next")}
                  <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                </Button>
              ) : (
                <Button type="button" className="col-start-3 justify-self-end" onClick={() => go(index, true)}>
                  <ListChecks className="size-4" aria-hidden />
                  {t("review")}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * AA11 (D-AA11-6, docs/04 §11.34): one essay answer — a textarea with a live
 * word count against the assessment's one limit. Over the limit the count turns
 * red and the text is not saved (the last saved one stands) until it is shorter.
 */
function EssayField({
  id,
  label,
  value,
  limit,
  over,
  onChange,
  onBlur,
}: {
  id: string;
  label: string;
  value: string;
  limit: number;
  over: boolean;
  onChange: (text: string) => void;
  onBlur: () => void;
}) {
  const t = useTranslations("StudentAssessments.take");
  const locale = useLocale();
  const words = countWords(value);
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="sr-only">{label}</Label>
      <Textarea
        id={id}
        dir="auto"
        rows={8}
        value={value}
        maxLength={ESSAY_MAX_CHARS}
        aria-describedby={`${id}-count`}
        aria-invalid={over ? true : undefined}
        // 16px: a phone zooms into a smaller field, which would push the time off the screen.
        className="text-base short:h-32"
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
      />
      <p
        id={`${id}-count`}
        aria-live="polite"
        className={cn("text-xs tabular-nums", over ? "font-medium text-danger-fg" : "text-text-secondary")}
      >
        {t("wordCount", { count: formatNumber(words, locale), limit: formatNumber(limit, locale) })}
      </p>
      {over ? <FormMessage className="text-xs">{t("overLimit", { limit: formatNumber(limit, locale) })}</FormMessage> : null}
    </div>
  );
}
