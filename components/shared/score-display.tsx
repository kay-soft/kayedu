import { useLocale, useTranslations } from "next-intl";

import { percentage as percentageOf, type ScoreMode } from "@/lib/assessments";
import { formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * A final quiz score (Z3, D-Z03 item 7, docs/04 §11.35): the **percentage
 * first, large** — "70%" — with "7 / 10 points" under it. Rounded to a whole
 * percent through `formatPercent` (lib/format.ts). Pure display: it is only
 * ever handed a score the viewer may already see (CLAUDE.md rule 11) — it
 * reveals nothing itself. `lg` is a result page's headline; `sm` sits in a
 * list row or a table cell. Works in a Server or a Client Component.
 *
 * AA11 (D-AA11-2): `mode` is the teacher's "Score shown as". PERCENT (the
 * default) is unchanged; POINTS puts "7 / 9" first and large, the percentage
 * under it. The stored score is points either way.
 */
export function ScoreDisplay({
  score,
  maxScore,
  size = "lg",
  align = "start",
  mode = "PERCENT",
  className,
}: {
  score: number;
  maxScore: number;
  size?: "lg" | "sm";
  align?: "start" | "end";
  mode?: ScoreMode;
  className?: string;
}) {
  const t = useTranslations("Shared.score");
  const locale = useLocale();
  const percent = formatPercent(percentageOf(score, maxScore), locale);
  if (mode === "POINTS") {
    return (
      <div
        data-score-display
        data-score-mode="POINTS"
        className={cn("flex min-w-0 flex-col tabular-nums", align === "end" ? "items-end text-end" : "items-start text-start", className)}
      >
        <span
          data-score-points
          dir="ltr"
          className={cn("font-bold leading-none text-text-primary", size === "lg" ? "text-4xl sm:text-5xl" : "text-lg")}
        >
          {t("pointsHeadline", { scoreText: formatNumber(score, locale), maxText: formatNumber(maxScore, locale) })}
        </span>
        <span data-score-percent className={cn("text-text-secondary", size === "lg" ? "mt-1.5 text-sm" : "mt-0.5 text-xs")}>
          {t("percentLine", { percent })}
        </span>
      </div>
    );
  }
  return (
    <div
      data-score-display
      data-score-mode="PERCENT"
      className={cn("flex min-w-0 flex-col tabular-nums", align === "end" ? "items-end text-end" : "items-start text-start", className)}
    >
      <span
        data-score-percent
        className={cn(
          "font-bold leading-none text-text-primary",
          size === "lg" ? "text-4xl sm:text-5xl" : "text-lg",
        )}
      >
        {percent}
      </span>
      <span data-score-points className={cn("text-text-secondary", size === "lg" ? "mt-1.5 text-sm" : "mt-0.5 text-xs")}>
        {t("points", { scoreText: formatNumber(score, locale), maxText: formatNumber(maxScore, locale), max: maxScore })}
      </span>
    </div>
  );
}
