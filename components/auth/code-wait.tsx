"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { FormMessage } from "@/components/shared/form-message";
import { elapsedParts, formatNumber, formatTwoDigits } from "@/lib/format";
import type { CodeWait } from "@/lib/phone-code/wait";

/**
 * How long until the next phone code (FIX2, D-FIX2-2). The seconds come from the
 * server; the page counts them down from the moment they arrived, by the
 * browser's running time and never its clock. Nothing is asked again: at zero
 * the button works, and the server decides.
 */
export function useSecondsLeft(wait: CodeWait | undefined): number {
  const [clock, setClock] = useState({ wait, left: wait?.seconds ?? 0 });
  // Another answer from the server starts the count again.
  if (clock.wait !== wait) setClock({ wait, left: wait?.seconds ?? 0 });

  useEffect(() => {
    const seconds = wait?.seconds;
    if (!seconds) return;
    const from = performance.now();
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil(seconds - (performance.now() - from) / 1000));
      setClock({ wait, left });
      if (left === 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [wait]);

  return clock.wait === wait ? clock.left : (wait?.seconds ?? 0);
}

/** One line: why, and how long. Nothing once the wait is over. */
export function CodeWaitText({ wait, left }: { wait: CodeWait | undefined; left: number }) {
  const t = useTranslations("PhoneCode.wait");
  const locale = useLocale();
  if (!wait || (wait.seconds !== null && left === 0)) return null;
  if (wait.reason === "paused") return <FormMessage tone="warning">{t("paused")}</FormMessage>;

  const { hours, minutes, seconds } = elapsedParts(left * 1000);
  const time =
    hours > 0
      ? t("hours", { hours: formatNumber(hours, locale), minutes: formatNumber(minutes, locale) })
      : `${formatNumber(minutes, locale)}:${formatTwoDigits(seconds, locale)}`;
  const reason = wait.reason ?? "wait";
  // A changing second is read by nobody: the sentence is announced once, when it appears.
  return (
    <FormMessage tone={reason === "wait" ? "info" : "warning"}>
      {t.rich(reason, {
        time: () => (
          <span aria-live="off" className="font-medium tabular-nums">
            {time}
          </span>
        ),
      })}
    </FormMessage>
  );
}
