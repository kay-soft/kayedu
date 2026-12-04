"use client";

import { useTranslations } from "next-intl";
import { TriangleAlert } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import type { JoinSummary } from "@/lib/join-summary";

/**
 * The body of every join confirmation (U8): what / where / when / cost, and
 * the one line that money is not taken here. Presentational only — the text
 * arrives formatted from `buildJoinSummary`.
 *
 * Y17 (D-Y17 item 3): when the student's own schedule overlaps, an amber
 * block first says so — one line per clash with a link to leave that class
 * (or cancel that booking). It never blocks: the dialog's Confirm then reads
 * "Continue anyway" (`joinSubmitLabel`).
 */
export function JoinSummaryList({ summary }: { summary: JoinSummary }) {
  const t = useTranslations("StudentActions.join");

  const clashes = summary.clashes ?? [];

  return (
    <div className="flex flex-col gap-4">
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

/** The dialog's Confirm label: "Continue anyway" once anything overlaps (Y17), else "Confirm". */
export function useJoinSubmitLabel(summary: JoinSummary): string {
  const t = useTranslations("StudentActions.join");
  return (summary.clashes?.length ?? 0) > 0 ? t("continueAnyway") : t("confirm");
}
