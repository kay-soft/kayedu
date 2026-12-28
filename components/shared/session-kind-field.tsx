"use client";

import { useTranslations } from "next-intl";

import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";
import { SESSION_KINDS } from "@/lib/session-kinds";
import { cn } from "@/lib/utils";

export type SessionKindValue = (typeof SESSION_KINDS)[number];

/**
 * **Regular, Revision or Exam** — only one (BUG7, D-BUG7-1), with a line that
 * says what the chosen one means. The one control for it: New session, a
 * teacher's request and their assistant's. It posts `sessionKind`.
 */
export function SessionKindField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: SessionKindValue;
  onChange: (kind: SessionKindValue) => void;
}) {
  const t = useTranslations("SessionKindField");
  return (
    <div className="flex flex-col gap-2">
      <input type="hidden" name="sessionKind" value={value} />
      <div role="group" id={id} aria-label={t("label")} aria-describedby={`${id}-hint`} className={cn(SEGMENTED_GROUP, "sm:max-w-md")}>
        {SESSION_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            id={`${id}-${kind.toLowerCase()}`}
            aria-pressed={value === kind}
            onClick={() => onChange(kind)}
            className={segmentClass(value === kind)}
          >
            {t(`kinds.${kind}`)}
          </button>
        ))}
      </div>
      <p id={`${id}-hint`} className="text-xs text-text-muted" aria-live="polite">
        {t(`hints.${value}`)}
      </p>
    </div>
  );
}
