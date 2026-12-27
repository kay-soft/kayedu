import { useLocale, useTranslations } from "next-intl";

import { PaidWithText } from "@/components/shared/paid-with-text";
import { formatDateTime } from "@/lib/format";
import type { MethodCorrectionView, MethodPart } from "@/lib/method-correction";
import { displayName } from "@/lib/person-name";
import { cn } from "@/lib/utils";

/** "Corrected: Cash → InstaPay" (BUG1B). The arrow points the way each language reads. */
export function MethodChangeText({ from, to }: { from: readonly MethodPart[]; to: readonly MethodPart[] }) {
  const t = useTranslations("MethodCorrection");
  return <>{t.rich("line", { from: () => <PaidWithText parts={from} />, to: () => <PaidWithText parts={to} /> })}</>;
}

/** The method on a print or a receipt: the current one, and the word "Corrected" when it was changed (D-BUG1B-7). */
export function PrintedMethod({ corrected, children }: { corrected: boolean; children: React.ReactNode }) {
  const t = useTranslations("MethodCorrection");
  return corrected ? t.rich("printed", { method: () => children }) : children;
}

/**
 * Everything a row's method was before (BUG1B, D-BUG1B-6; docs/04 §11.66): one
 * line per correction, oldest first, with who, when and why. For the staff who
 * can open the row; a print shows `PrintedMethod` instead.
 */
export function MethodCorrections({
  corrections,
  timeZone,
  className,
}: {
  corrections: readonly MethodCorrectionView[] | undefined;
  timeZone: string;
  className?: string;
}) {
  const t = useTranslations("MethodCorrection");
  const locale = useLocale();
  if (!corrections || corrections.length === 0) return null;
  return (
    <ul data-method-corrections className={cn("flex min-w-0 flex-col gap-1 text-xs text-text-secondary", className)}>
      {corrections.map((correction) => (
        <li key={correction.id} className="min-w-0 break-words">
          <span className="font-medium text-text-primary">
            <MethodChangeText from={correction.from} to={correction.to} />
          </span>
          {" · "}
          {t("by", {
            name: correction.by ? displayName(correction.by, locale) : t("unknownStaff"),
            time: formatDateTime(new Date(correction.at), locale, timeZone),
          })}
          {" · "}
          {t("reasonLine", { reason: correction.reason })}
        </li>
      ))}
    </ul>
  );
}
