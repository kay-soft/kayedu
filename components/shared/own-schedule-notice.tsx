"use client";

import { useState } from "react";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { WorkspaceDot } from "@/components/shared/workspace-dot";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDate, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import type { OwnOverlap, OwnOverlapState } from "@/lib/validation/own-schedule";
import { cn } from "@/lib/utils";

/**
 * The teacher's own-schedule warning (AA10, T32, D-AA10-4; docs/04 §11.12) —
 * an amber notice: "You already have <session> at <place> at this time",
 * one line per overlap with its date and time (each a link to the teacher's
 * own page for it, in a new tab so the form keeps what was typed), and a
 * **Continue anyway** tick posted as `confirmOwnOverlap`. It never blocks:
 * the tick is the whole decision, and the server writes once it is posted.
 * Only the teacher's own sessions are ever listed — never another teacher's,
 * never a room. It sits beside the branch's own conflict notice, which is
 * unchanged.
 */
export function OwnScheduleNotice({
  overlaps,
  total,
  confirmed,
  onConfirmedChange,
  idPrefix,
  className,
}: {
  overlaps: OwnOverlap[];
  total: number;
  confirmed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
  idPrefix: string;
  className?: string;
}) {
  const t = useTranslations("OwnSchedule");
  const locale = useLocale();
  if (overlaps.length === 0) return null;
  const more = total - overlaps.length;
  return (
    <div role="status" className={cn("flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-bg p-3 text-sm text-warning-fg", className)}>
      <p className="flex items-start gap-2 font-medium">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0">{t("title")}</span>
      </p>
      <ul className="flex flex-col gap-1 ps-6">
        {overlaps.map((overlap) => (
          <li key={overlap.sessionId} className="list-disc">
            {t.rich("line", {
              session: overlap.className,
              place: overlap.placeName,
              date: formatDate(new Date(`${overlap.date}T12:00:00.000Z`), locale),
              time: formatTimeRange(overlap.startTime, overlap.endTime, locale),
              link: (chunks) => (
                <Link
                  href={overlap.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-baseline gap-0.5 rounded-sm font-medium text-text-primary underline underline-offset-2 hover:text-brand focus-ring"
                >
                  {chunks}
                  <ExternalLink className="size-3 shrink-0 self-center" aria-hidden />
                  <span className="sr-only">{t("opensInNewTab")}</span>
                </Link>
              ),
              where: (chunks) => (
                <span className="inline-flex items-center gap-1 font-medium text-text-primary">
                  {overlap.placeKind === "workspace" ? <WorkspaceDot color={overlap.placeColor} /> : null}
                  {chunks}
                </span>
              ),
            })}
          </li>
        ))}
        {more > 0 ? <li className="list-disc">{t("more", { count: more })}</li> : null}
      </ul>
      <label htmlFor={`${idPrefix}-confirm-own-overlap`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md ps-1 text-text-primary">
        <Checkbox
          id={`${idPrefix}-confirm-own-overlap`}
          name="confirmOwnOverlap"
          checked={confirmed}
          onCheckedChange={(checked) => onConfirmedChange(checked === true)}
        />
        <span className="flex flex-col">
          <span className="font-medium">{t("confirm")}</span>
          <span className="text-xs text-text-secondary">{t("confirmHint")}</span>
        </span>
      </label>
    </div>
  );
}

/**
 * The confirmation half of the warning: the list, the tick (reset whenever the
 * list changes, so one tick never covers a different overlap), and `blocked` —
 * the submit waits for the tick. The list is what the last submit answered
 * (`answer`, from `useSlotAnswer`), else what the live check found (`live`).
 *
 * `apply(formData)` posts the tick, and keeps posting it while the form asks
 * the same thing (`question`): the next answer may be the branch engine's own
 * conflict list instead, which replaces this one, and the teacher must not be
 * asked about the same overlap twice. BUG2: another day or time is another
 * question — the warning and its tick are gone.
 */
export function useOwnOverlapConfirmation(
  answer: (OwnOverlapState & { status?: string }) | undefined,
  question: string,
  live?: OwnOverlapState | null,
) {
  const found = answer?.ownOverlaps?.length ? answer : live;
  const overlaps = found?.ownOverlaps ?? [];
  const key = JSON.stringify(overlaps.map((overlap) => overlap.sessionId));
  const [agreed, setAgreed] = useState<{ question: string; key: string } | null>(null);
  // A save went through: a form still on screen (Add slot, a request form)
  // starts over, so its next write is asked about again.
  const [seen, setSeen] = useState(answer);
  if (answer !== seen) {
    setSeen(answer);
    if (answer?.status) setAgreed(null);
  }
  const standing = agreed !== null && agreed.question === question;
  const confirmed = overlaps.length > 0 && standing && agreed.key === key;
  return {
    overlaps,
    total: found?.ownOverlapTotal ?? overlaps.length,
    confirmed,
    setConfirmed: (value: boolean) => setAgreed(value ? { question, key } : null),
    blocked: overlaps.length > 0 && !confirmed,
    apply: (formData: FormData) => {
      if (confirmed || (standing && overlaps.length === 0)) formData.set("confirmOwnOverlap", "on");
    },
  };
}
