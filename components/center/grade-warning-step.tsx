"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowUpCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { GradeChanged, GradeWarning } from "@/lib/grade-warning";

/**
 * Y8 (D-Y08, docs/04 §14.5) — "Is this the right student?", the step that
 * comes before anything is written when the student's grade or education system
 * (BUG3) — here, or on their account — differs from the class's or session's.
 * When only the system differs the answers are Cancel and Continue. The answers:
 * **Cancel** · **Continue anyway** · **Change their grade here to X and
 * continue** (only with `student.promote`, and only when this branch's grade
 * is the one that differs) · and, Z4 (D-Z04), for a class of a **higher**
 * grade while the student holds classes of the grade here, **Move them to X:
 * leave their Y classes and continue** (needs `class.manage` and
 * `student.promote`; shown disabled with the reason without them). The move
 * opens its own confirmation naming every class they'll leave and saying their
 * attendance and payments stay on record. While they hold classes of the
 * grade here, Change is shown disabled with that reason (the server refuses it
 * too). **FIX1 (D-FIX1-7):** what the student already has at the same time is
 * said here too, under the grade; alone, it is titled "Another class at the
 * same time" and asks Cancel or Continue. An amber notice (pending/warning semantics, docs/04 §2); on a phone the
 * buttons stack full width with the primary last.
 *
 * Two ways to answer: `onContinue` / `onChange` / `onMove` (a host that sends
 * the form itself — the confirm panel), or `asSubmit` (a host whose
 * `<form action>` is the action: the answer buttons are submit buttons
 * carrying `name="gradeDecision"`, and the move's confirm also carries the
 * `moveClassIds` it named, so the form's other fields go with them).
 */
export function GradeWarningStep({
  warning,
  refusal,
  pending,
  onCancel,
  onContinue,
  onChange,
  onMove,
  asSubmit = false,
  takeFocus = false,
}: {
  warning: GradeWarning;
  /** The server's refusal of the last answer, if any. */
  refusal?: "gradeHasClasses" | "gradeNotOffered" | "gradeMoveChanged" | null;
  pending: boolean;
  onCancel: () => void;
  onContinue?: () => void;
  onChange?: () => void;
  /** Z4 — with the ids of the classes the confirmation named. */
  onMove?: (classIds: string[]) => void;
  asSubmit?: boolean;
  /** BUG3 — a long form (a new student): bring the question into view and put the keyboard on Cancel. */
  takeFocus?: boolean;
}) {
  const t = useTranslations("Reception.gradeWarning");
  // Tied to this warning: a fresh one from the server (e.g. the classes changed) starts over.
  const [confirmingFor, setConfirmingFor] = useState<GradeWarning | null>(null);
  const confirmingMove = confirmingFor === warning;
  const stepRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!takeFocus) return;
    stepRef.current?.scrollIntoView({ block: "nearest" });
    stepRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [takeFocus, warning]);
  const currentClasses = warning.currentClasses ?? [];
  const holdsClasses = currentClasses.length > 0;
  const changeShown = warning.canChange && refusal !== "gradeHasClasses" && refusal !== "gradeNotOffered";
  const changeEnabled = changeShown && !holdsClasses;
  const moveOffered = Boolean(warning.move) && holdsClasses;
  const moveEnabled = moveOffered && warning.move!.allowed;
  const primary = moveEnabled ? "move" : changeEnabled ? "change" : "continue";
  const moveIds = currentClasses.map((entry) => entry.id).join(",");
  const answer = (decision: "continue" | "change" | "move", run?: () => void) =>
    asSubmit
      ? ({ type: "submit", name: "gradeDecision", value: decision } as const)
      : ({ type: "button", onClick: run } as const);

  if (confirmingMove && warning.move) {
    return (
      <div
        role="alertdialog"
        aria-labelledby="grade-move-title"
        className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning-bg p-4"
      >
        <p id="grade-move-title" className="flex items-center gap-2 text-sm font-semibold text-text-primary">
          <ArrowUpCircle className="size-4 shrink-0 text-warning-fg" aria-hidden />
          {t("moveConfirmTitle", { name: warning.name, grade: warning.targetGrade })}
        </p>
        <div className="flex flex-col gap-1 text-sm text-text-primary">
          <p>{t("moveConfirmLeaves", { name: warning.name, count: currentClasses.length, grade: warning.move.fromGrade })}</p>
          <ul className="list-disc ps-5">
            {currentClasses.map((entry) => (
              <li key={entry.id}>{entry.label}</li>
            ))}
          </ul>
        </div>
        <p className="text-sm text-text-secondary">{t("moveConfirmKeeps")}</p>
        {asSubmit ? <input type="hidden" name="moveClassIds" value={moveIds} /> : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full px-4 sm:w-auto"
            onClick={() => setConfirmingFor(null)}
            disabled={pending}
          >
            {t("moveBack")}
          </Button>
          <Button
            {...answer("move", () => onMove?.(currentClasses.map((entry) => entry.id)))}
            className="h-auto min-h-11 w-full px-4 whitespace-normal sm:w-auto"
            disabled={pending}
          >
            {pending ? <Spinner /> : null}
            {t("moveConfirm", { count: currentClasses.length })}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={stepRef}
      role="alertdialog"
      aria-labelledby="grade-warning-title"
      className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning-bg p-4"
    >
      <p id="grade-warning-title" className="flex items-center gap-2 text-sm font-semibold text-text-primary">
        <AlertTriangle className="size-4 shrink-0 text-warning-fg" aria-hidden />
        {t(warning.differs.grade || warning.differs.system ? "title" : "clashTitle")}
      </p>
      <WarningLines warning={warning} />

      {refusal === "gradeHasClasses" ? (
        // A div, not FormMessage: the classes are a list, which a <p> cannot hold.
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-sm text-danger-fg"
        >
          <p>{t("hasClasses", { name: warning.name })}</p>
          {warning.blockingClasses && warning.blockingClasses.length > 0 ? (
            <ul className="list-disc ps-5">
              {warning.blockingClasses.map((label, index) => (
                <li key={`${label}-${index}`}>{label}</li>
              ))}
            </ul>
          ) : null}
          <p>{t("hasClassesHint")}</p>
        </div>
      ) : null}
      {refusal === "gradeNotOffered" ? <FormMessage>{t("notOffered", { grade: warning.targetGrade })}</FormMessage> : null}
      {refusal === "gradeMoveChanged" ? <FormMessage>{t("moveChanged", { name: warning.name })}</FormMessage> : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button
          {...answer("continue", onContinue)}
          variant={primary === "continue" ? "default" : "outline"}
          className="h-11 w-full px-4 sm:w-auto"
          disabled={pending}
        >
          {pending && primary === "continue" ? <Spinner /> : null}
          {t("continue")}
        </Button>
        {changeShown ? (
          <Button
            {...answer("change", onChange)}
            variant={primary === "change" ? "default" : "outline"}
            className="h-auto min-h-11 w-full px-4 whitespace-normal sm:w-auto"
            disabled={pending || !changeEnabled}
            aria-describedby={holdsClasses ? "grade-change-reason" : undefined}
          >
            {pending && primary === "change" ? <Spinner /> : null}
            {t("change", { grade: warning.targetGrade })}
          </Button>
        ) : null}
        {moveOffered ? (
          <Button
            type="button"
            onClick={() => setConfirmingFor(warning)}
            className="h-auto min-h-11 w-full px-4 whitespace-normal sm:w-auto"
            disabled={pending || !moveEnabled}
            aria-describedby={moveEnabled ? undefined : "grade-move-reason"}
          >
            <ArrowUpCircle className="size-4" aria-hidden />
            {t("move", { grade: warning.targetGrade, from: warning.move!.fromGrade })}
          </Button>
        ) : null}
      </div>
      {changeShown && holdsClasses ? (
        <p id="grade-change-reason" className="text-xs text-text-secondary">
          {t("changeBlocked", {
            name: warning.name,
            count: currentClasses.length,
            grade: warning.branchGrade ?? "",
            move: moveOffered ? "yes" : "no",
          })}
        </p>
      ) : null}
      {moveOffered && !moveEnabled ? (
        <p id="grade-move-reason" className="text-xs text-text-secondary">
          {t("moveNoPermission")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * BUG3 (D-BUG3-1): one sentence for each half that differs — "Sara is in
 * American. This class is IG." — naming what this branch has on file, what
 * their account says, or both when the two are not the same. FIX1: then one for
 * each class or session they have at the same time.
 */
function WarningLines({ warning }: { warning: GradeWarning }) {
  const t = useTranslations("Reception.gradeWarning");
  const line = (branch: string | null, account: string | null, target: string) =>
    t("line", {
      name: warning.name,
      layers: branch === null ? "account" : account === null || account === branch ? "branch" : "both",
      branch: branch ?? "",
      account: account ?? "",
      kind: warning.targetKind,
      target,
    });
  return (
    <div className="flex flex-col gap-1 text-sm text-text-primary">
      {warning.differs.grade ? <p>{line(warning.branchGrade, warning.accountGrade, warning.targetGrade)}</p> : null}
      {warning.system ? <p>{line(warning.system.branch, warning.system.account, warning.system.target)}</p> : null}
      {warning.clashes?.named.map((clash) => <p key={clash.label + clash.day + clash.time}>{t("clash", { name: warning.name, ...clash })}</p>)}
      {warning.clashes?.unnamed ? <p>{t("clashOther", { name: warning.name })}</p> : null}
      <p>{t("ask")}</p>
    </div>
  );
}

/** "Ask Mariam to update her own grade in Account → Study details." — after a change (or a move) here. */
export function GradeChangedNote({ changed }: { changed: GradeChanged }) {
  const text = useGradeChangedText();
  return <FormMessage tone="info">{text(changed)}</FormMessage>;
}

/** The one wording of "the grade here changed" — a change, or (Z4) a move with the classes left. */
export function useGradeChangedText(): (changed: GradeChanged) => string {
  const t = useTranslations("Reception.gradeWarning");
  return useCallback((changed: GradeChanged) => {
    if (changed.leftClasses !== undefined) {
      return t(changed.askAccount ? "movedAskAccount" : "moved", { name: changed.name, count: changed.leftClasses });
    }
    return changed.askAccount ? t("changedAskAccount", { name: changed.name }) : t("changed", { name: changed.name });
  }, [t]);
}
