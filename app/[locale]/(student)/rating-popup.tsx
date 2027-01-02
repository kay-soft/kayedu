"use client";

import { startTransition, useState } from "react";
import { Star } from "lucide-react";
import { useTranslations } from "next-intl";

import { submitSessionRatingsAction } from "@/app/[locale]/(student)/actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IDLE_RATING_STATE } from "@/lib/validation/ratings";
import { cn } from "@/lib/utils";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

export type PendingRatingSessionView = {
  sessionId: string;
  date: string;
  centerName: string;
  teacherName: string;
  subjectName: string | null;
};

const SCORES = [1, 2, 3, 4, 5] as const;

/**
 * The mandatory rating pop-up (M17, made mandatory at Y1 — D-Y01, spec §5
 * "Teacher ratings"): every session this student **attended** in the last 7
 * days and has not rated yet. It cannot be skipped or closed — no Skip, no
 * close button, Escape and an outside click are ignored, and focus stays
 * trapped in it — until every listed session has a score; then **Submit** is
 * enabled and writes them all in one action. Nothing writes a skip any more
 * (`SessionRatingSkip` stays in the schema only so a skip written before Y1 is
 * still honoured: that session is not listed).
 *
 * The scores are picked in the form (stars, a radio group per session) and
 * kept there through a refusal; the server re-checks attendance for each one.
 * The rating stays anonymous and average-only.
 */
export function RatingPopup({ sessions }: { sessions: PendingRatingSessionView[] }) {
  const t = useTranslations("RatingPopup");
  const [scores, setScores] = useState<Record<string, number>>({});
  const [state, formAction, pending] = useGuardedActionState(submitSessionRatingsAction, IDLE_RATING_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("ratingSent") });

  if (sessions.length === 0 || state.status === "rated") return null;

  const done = sessions.filter((session) => scores[session.sessionId]).length;
  const complete = done === sessions.length;

  const submit = () => {
    if (!complete) return;
    const formData = new FormData();
    formData.set(
      "ratings",
      JSON.stringify(sessions.map((session) => ({ sessionId: session.sessionId, score: scores[session.sessionId] }))),
    );
    startTransition(() => formAction(formData));
  };

  return (
    <Dialog
      open
      // Mandatory: nothing the person does outside the form dismisses it. The
      // dialog is controlled and always open; Escape and an outside click are
      // refused at the source as well.
      onOpenChange={() => undefined}
      disablePointerDismissal
    >
      <DialogContent showClose={false}>
        <DialogHeader className="pe-4 sm:pe-6">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {sessions.map((session) => (
            <RatingRow
              key={session.sessionId}
              session={session}
              score={scores[session.sessionId] ?? 0}
              disabled={pending}
              onScore={(score) => setScores((previous) => ({ ...previous, [session.sessionId]: score }))}
            />
          ))}
        </DialogBody>
        <DialogFooter className="sticky bottom-0 bg-surface sm:items-center">
          {state.error ? <AnswerMessage answer={state} className="sm:me-auto">{t(`errors.${state.error}`)}</AnswerMessage> : null}
          <p className="text-sm text-text-secondary sm:me-auto" aria-live="polite">
            {t("progress", { done, total: sessions.length })}
          </p>
          <Button type="button" className="h-11 w-full px-4 sm:w-auto sm:min-w-28" disabled={!complete || pending} onClick={submit}>
            {pending ? <Spinner /> : null}
            {pending ? t("submitting") : t("submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RatingRow({
  session,
  score,
  disabled,
  onScore,
}: {
  session: PendingRatingSessionView;
  score: number;
  disabled: boolean;
  onScore: (score: number) => void;
}) {
  const t = useTranslations("RatingPopup");
  const [hovered, setHovered] = useState(0);
  const name = session.subjectName ?? t("session");
  // The run up to the pointer previews the score before it is committed. Focus does
  // not (UI1): the dialog opens with focus on the first star, which looked chosen.
  const shown = hovered || score;

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
      <div className="min-w-0">
        <p className="break-words text-sm font-medium text-text-primary">{name}</p>
        <p className="break-words text-xs text-text-muted">
          {t("meta", { teacher: session.teacherName, center: session.centerName, date: session.date })}
        </p>
      </div>

      {/* Stars, not numbers (docs/04 §11.5): one radio group per session. */}
      <div
        role="radiogroup"
        aria-label={t("groupLabel", { session: name })}
        className="flex flex-wrap items-center gap-1"
        onMouseLeave={() => setHovered(0)}
      >
        {SCORES.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={score === value}
            aria-label={t("scoreLabel", { score: value })}
            disabled={disabled}
            onClick={() => onScore(value)}
            onMouseEnter={() => setHovered(value)}
            className={cn(
              "flex size-11 shrink-0 items-center justify-center rounded-lg",
              "transition-ui-fast focus-ring hover:bg-surface-hover active:bg-surface-active",
              "disabled:pointer-events-none disabled:opacity-50",
              value <= shown ? "text-warning-fg" : "text-text-muted",
            )}
          >
            <Star className="size-6" aria-hidden fill={value <= shown ? "currentColor" : "none"} />
          </button>
        ))}
      </div>
    </div>
  );
}
