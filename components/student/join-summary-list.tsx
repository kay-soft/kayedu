"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Phone, TriangleAlert } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import type { JoinSummary } from "@/lib/join-summary";
import type { StudentActionState } from "@/lib/validation/student";

/**
 * The body of every join confirmation (U8): what / where / when / cost, and
 * the one line that money is not taken here. Presentational only — the text
 * arrives formatted from `buildJoinSummary`.
 *
 * Y17 (D-Y17 item 3): when the student's own schedule overlaps, an amber
 * block first says so — one line per clash with a link to leave that class
 * (or cancel that booking). It never blocks: the dialog's Confirm then reads
 * "Continue anyway" (`joinSubmitLabel`). BUG3 (note 12): the same for a class
 * or session of another grade or education system than the student's; the
 * hidden `studyOk` says they saw it. ADD7 (D-ADD7-15): a private student is told that
 * their own number goes to the branch with it; `numberOk` says they saw that.
 */
export function JoinSummaryList({ summary }: { summary: JoinSummary }) {
  const t = useTranslations("StudentActions.join");

  const clashes = summary.clashes ?? [];
  const study = summary.study ?? [];

  return (
    <div className="flex flex-col gap-4">
      {summary.number ? (
        <div role="status" data-join-number className="flex items-start gap-2 rounded-lg border border-info/30 bg-info-bg p-3 text-sm text-info-fg">
          <input type="hidden" name="numberOk" value="true" />
          <Phone className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p className="min-w-0">{summary.number}</p>
        </div>
      ) : null}
      {study.length > 0 ? (
        <div role="status" data-join-study className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-bg p-3 text-sm text-warning-fg">
          <input type="hidden" name="studyOk" value="true" />
          <p className="flex items-center gap-2 font-semibold">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            {t("studyTitle")}
          </p>
          {study.map((line) => (
            <p key={line} dir="auto">
              {line}
            </p>
          ))}
          <p className="text-xs">{t("studyNote")}</p>
        </div>
      ) : null}
      {clashes.length > 0 ? (
        <div role="status" data-join-clash className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-bg p-3 text-sm text-warning-fg">
          <p className="flex items-center gap-2 font-semibold">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            {t("clashTitle")}
          </p>
          <ul className="flex flex-col gap-2">
            {clashes.map((clash) => (
              <li key={clash.text} className="flex flex-col gap-0.5">
                <span dir="auto">{clash.text}</span>
                <Link
                  href={clash.href}
                  className="inline-flex min-h-11 w-fit items-center font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:min-h-0"
                >
                  {clash.linkLabel}
                </Link>
              </li>
            ))}
          </ul>
          <p className="text-xs">{t("clashNote")}</p>
        </div>
      ) : null}
      <dl className="grid gap-3 sm:grid-cols-2">
        <Row label={t("class")}>{summary.classLabel}</Row>
        <Row label={t("branch")}>{summary.branch}</Row>
        <Row label={t("teacher")}>{summary.teacher}</Row>
        <Row label={t("price")}>{summary.price}</Row>
        {summary.when ? (
          <Row label={t("when")} wide>
            <span dir="auto">{summary.when}</span>
          </Row>
        ) : null}
        {summary.schedule && summary.schedule.length > 0 ? (
          <Row label={t("schedule")} wide>
            <ul className="flex flex-col gap-0.5">
              {summary.schedule.map((slot) => (
                <li key={slot}>{slot}</li>
              ))}
            </ul>
          </Row>
        ) : null}
        {summary.period ? (
          <Row label={t("period")} wide>
            {summary.period}
          </Row>
        ) : null}
      </dl>
      <p className="rounded-lg bg-surface-hover p-3 text-sm text-text-secondary">{t("noCharge")}</p>
    </div>
  );
}

function Row({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "flex flex-col gap-0.5 sm:col-span-2" : "flex flex-col gap-0.5"}>
      <dt className="text-xs font-medium text-text-muted">{label}</dt>
      <dd className="text-sm font-medium text-text-primary">{children}</dd>
    </div>
  );
}

/** The dialog's Confirm label: "Continue anyway" once anything overlaps (Y17) or is for another grade or system (BUG3), else "Confirm". */
export function useJoinSubmitLabel(summary: JoinSummary): string {
  const t = useTranslations("StudentActions.join");
  return (summary.clashes?.length ?? 0) + (summary.study?.length ?? 0) > 0 ? t("continueAnyway") : t("confirm");
}

/**
 * BUG3 — the server asked about the grade or system (the page was older than
 * the student's details): the confirmation opens again with its words, until
 * it is answered or closed.
 */
export function useStudyAsked(
  state: StudentActionState,
  summary: JoinSummary,
): { summary: JoinSummary; asked: boolean; dismiss: () => void } {
  const [dismissed, setDismissed] = useState<StudentActionState | null>(null);
  const asked = (state.error === "studyMismatch" || state.error === "numberAsk") && dismissed !== state;
  return {
    summary: {
      ...summary,
      ...(state.study && state.study.length > 0 ? { study: state.study } : {}),
      ...(state.number ? { number: state.number } : {}),
    },
    asked,
    dismiss: () => setDismissed(state),
  };
}
