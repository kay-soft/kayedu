"use client";

import { RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { useDraftForm } from "@/lib/client/form-draft";
import { cn } from "@/lib/utils";

/**
 * "Restored what you typed" (AA3, docs/04 §11.15) — above a form that was
 * rebuilt from its draft, after a language switch (and only then). **Start again**
 * is the explicit discard: the form goes back to its own start. A password is
 * never kept, so the note asks for it again when one had been typed.
 */
export function DraftNote({ className }: { className?: string }) {
  const t = useTranslations("Shared.draft");
  const draft = useDraftForm();
  if (!draft?.restored) return null;

  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-info/30 bg-info-bg ps-3 pe-1 text-sm text-info-fg",
        className,
      )}
    >
      <span className="min-w-0 py-2">
        {t("restored")}
        {draft.askAgain ? <> {t("askAgain")}</> : null}
      </span>
      <Button type="button" variant="ghost" size="sm" className="text-info-fg" onClick={draft.startAgain}>
        <RotateCcw className="size-4" aria-hidden />
        {t("startAgain")}
      </Button>
    </div>
  );
}
