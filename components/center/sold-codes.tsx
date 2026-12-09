"use client";

import { useState } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * **Codes sold (Z7, D-Z07 items 3–5; docs/04 §11.46).** The access codes a
 * sale handed out, monospaced and left-to-right in either locale, each with a
 * Copy button (and Copy all for more than one). Shown only where the rule
 * lets the viewer see a sold code: the sale's own receipt and row to
 * `workbook.sell` / `workbook.manage`, and the confirmation of the screen
 * that just sold them. The caller decides; this only renders what it is
 * given. Nothing here logs a code.
 */
export function SoldCodesList({
  groups,
  className,
  tone = "default",
}: {
  /** One group per codes product (its title, when more than one product sold). */
  groups: { title?: string; codes: string[] }[];
  className?: string;
  /** `print`: no copy buttons (the printed receipt). */
  tone?: "default" | "print";
}) {
  const t = useTranslations("Codes.sold");
  const shown = groups.filter((group) => group.codes.length > 0);
  if (shown.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-3", className)} data-sold-codes>
      {shown.map((group, index) => (
        <div key={`${group.title ?? ""}-${index}`} className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-medium text-text-primary">
              <KeyRound className="size-4 text-text-secondary" aria-hidden />
              {group.title ? t("titleFor", { title: group.title }) : t("title", { count: group.codes.length })}
            </p>
            {tone === "default" && group.codes.length > 1 ? (
              <CopyButton text={group.codes.join("\n")} label={t("copyAll")} copiedLabel={t("copied")} />
            ) : null}
          </div>
          <ul className="flex flex-col gap-1.5">
            {group.codes.map((code) => (
              <li
                key={code}
                className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-1 md:min-h-10 print:min-h-0 print:border-text-primary"
              >
                <code dir="ltr" className="min-w-0 break-all font-mono text-sm font-semibold text-text-primary select-all">
                  {code}
                </code>
                {tone === "default" ? <CopyButton text={code} label={t("copy")} copiedLabel={t("copied")} iconOnly /> : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function CopyButton({
  text,
  label,
  copiedLabel,
  iconOnly = false,
}: {
  text: string;
  label: string;
  copiedLabel: string;
  iconOnly?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn("h-11 shrink-0 md:h-10 print:hidden", iconOnly ? "w-11 px-0 md:w-10" : "px-3")}
      aria-label={iconOnly ? (copied ? copiedLabel : label) : undefined}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => setCopied(false),
        );
      }}
    >
      {copied ? <Check className="size-4 text-success-fg" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {iconOnly ? null : copied ? copiedLabel : label}
      <span className="sr-only" aria-live="polite">
        {copied ? copiedLabel : ""}
      </span>
    </Button>
  );
}
