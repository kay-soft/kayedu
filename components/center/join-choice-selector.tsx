"use client";

import { CalendarCheck, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";

import type { JoinAs } from "@/lib/validation/staff-add";
import { cn } from "@/lib/utils";

/**
 * Y8 (D-Y08, docs/04 §14.5) — "This session only" / "Enrol in the class", the
 * choice every staff add of a student who isn't enrolled offers on a class
 * session. Built like the payment-method selector beside it: icon + label
 * buttons in a row, `aria-pressed`, the brand ring on the chosen one, 48px
 * desk targets, and a hidden `name="joinAs"` input the panel's one submit
 * carries. Controlled, so a refusal or the grade warning step never loses it.
 *
 * An option the role may not use is shown disabled with the reason under the
 * row (deny-by-default; the server refuses it regardless).
 */
export function JoinChoiceSelector({
  value,
  onChange,
  future,
  sessionDisabled = false,
  enrolDisabled = false,
}: {
  value: JoinAs;
  onChange: (value: JoinAs) => void;
  /** A future session: "This session only" books it (no money) instead of checking in. */
  future: boolean;
  sessionDisabled?: boolean;
  enrolDisabled?: boolean;
}) {
  const t = useTranslations("Reception.joinChoice");
  const options: { value: JoinAs; label: string; disabled: boolean; icon: React.ReactNode }[] = [
    {
      value: "session",
      label: t("session"),
      disabled: sessionDisabled,
      icon: <CalendarCheck className="size-4 shrink-0" aria-hidden />,
    },
    {
      value: "enrol",
      label: t("enrol"),
      disabled: enrolDisabled,
      icon: <UserPlus className="size-4 shrink-0" aria-hidden />,
    },
  ];

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-text-secondary">{t("label")}</span>
      <div role="group" aria-label={t("label")} className="flex flex-wrap gap-2">
        <input type="hidden" name="joinAs" value={value} />
        {options.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              disabled={option.disabled}
              onClick={() => onChange(option.value)}
              aria-pressed={selected}
              className={cn(
                "flex min-h-12 max-w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-ui focus-ring disabled:cursor-not-allowed disabled:opacity-50",
                selected
                  ? "border-brand bg-brand/10 text-brand ring-2 ring-brand/30"
                  : "border-border-control bg-surface text-text-secondary hover:border-border-control-hover hover:bg-surface-hover active:bg-surface-active",
              )}
            >
              {option.icon}
              <span className="truncate">{option.label}</span>
            </button>
          );
        })}
      </div>
      <p className="text-xs text-text-muted">
        {value === "enrol"
          ? future
            ? t("enrolFutureHint")
            : t("enrolHint")
          : future
            ? t("sessionFutureHint")
            : t("sessionHint")}
      </p>
      {enrolDisabled ? <p className="text-xs text-text-muted">{t("enrolNoPermission")}</p> : null}
      {sessionDisabled ? <p className="text-xs text-text-muted">{t("sessionNoPermission")}</p> : null}
    </div>
  );
}
