"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

const TABS = ["receipt", "details"] as const;
type Tab = (typeof TABS)[number];

/**
 * A session's receipt on screen (AA7, T18): **Receipt**, the short one that
 * prints, and **Details**, the full log (docs/04 §5 "Session receipt"). Both
 * are rendered on the server and passed in; this only says which one shows.
 * The arrow keys move between the two, as tabs do.
 */
export function ReceiptTabs({ receipt, details }: { receipt: ReactNode; details: ReactNode }) {
  const t = useTranslations("Sessions.receipt.tabs");
  const id = useId();
  const [tab, setTab] = useState<Tab>("receipt");
  const list = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next = tab === "receipt" ? "details" : "receipt";
    setTab(next);
    list.current?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div
        ref={list}
        role="tablist"
        aria-label={t("label")}
        onKeyDown={onKeyDown}
        className="grid grid-cols-2 gap-1 rounded-xl bg-surface-subtle p-1 sm:self-start"
      >
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`${id}-${key}`}
            data-tab={key}
            aria-selected={tab === key}
            aria-controls={`${id}-${key}-panel`}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
            className={cn(
              "focus-ring min-h-11 min-w-28 rounded-lg px-4 text-sm font-medium transition-ui-fast md:min-h-10",
              tab === key ? "bg-surface text-text-primary shadow-sm" : "text-text-secondary hover:text-text-primary",
            )}
          >
            {t(key)}
          </button>
        ))}
      </div>
      {TABS.map((key) => (
        <div key={key} role="tabpanel" id={`${id}-${key}-panel`} aria-labelledby={`${id}-${key}`} hidden={tab !== key}>
          {key === "receipt" ? receipt : details}
        </div>
      ))}
    </div>
  );
}
