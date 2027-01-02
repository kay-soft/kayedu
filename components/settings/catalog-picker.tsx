"use client";

import { startTransition, useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { selectCatalogEntriesAction } from "@/app/[locale]/(center)/settings/actions";
import type { CatalogEntryKind } from "@/components/settings/catalog-section";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/format";
import { foldSearchText } from "@/lib/search";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { IDLE_ACTION_STATE, type CatalogPickState } from "@/lib/validation/form";

/** One entry of the whole catalog list; `added` = this branch already has it. */
export type CatalogPickEntry = { value: string; label: string; added: boolean };

/** A list longer than this gets a box to search it. */
const SEARCH_FROM = 10;

/**
 * BUG4 (note 17) — pick several entries and add them together. The whole list is
 * there: what the branch already has is ticked, marked and cannot be ticked
 * again, so nobody wonders whether a grade is missing or already added.
 */
export function CatalogPicker({ kind, entries, title }: { kind: CatalogEntryKind; entries: CatalogPickEntry[]; title: string }) {
  const t = useTranslations("Settings.catalog.pick");
  const left = entries.filter((entry) => !entry.added).length;
  if (left === 0) return <FormMessage tone="info">{t("nothingLeft")}</FormMessage>;
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" className="h-11 w-full sm:w-auto sm:self-start md:h-10" onClick={openDialog}>
          <Plus className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <PickDialog {...dialog} kind={kind} entries={entries} title={title} />}
    />
  );
}

function PickDialog({
  open,
  onOpenChange,
  kind,
  entries,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: CatalogEntryKind;
  entries: CatalogPickEntry[];
  title: string;
}) {
  const t = useTranslations("Settings.catalog.pick");
  const tErrors = useTranslations("Settings.errors");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [state, formAction, pending] = useGuardedActionState<CatalogPickState>(selectCatalogEntriesAction, IDLE_ACTION_STATE);
  useActionFeedback(state, {
    success: (_status, answer) =>
      t("done", { added: answer.picked?.added ?? 0, skipped: (answer.picked?.already ?? 0) + (answer.picked?.missing ?? 0) }),
  });
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);

  const words = foldSearchText(query).split(" ").filter(Boolean);
  const shown = entries.filter((entry) => words.every((word) => foldSearchText(entry.label).includes(word)));
  const free = shown.filter((entry) => !entry.added);
  const allPicked = free.length > 0 && free.every((entry) => picked.has(entry.value));

  const toggle = (ids: string[], on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const id of ids) if (on) next.add(id);
        else next.delete(id);
      return next;
    });

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={t("description")}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData();
          formData.set("locale", locale);
          formData.set("kind", kind);
          for (const id of picked) formData.append("catalogId", id);
          startTransition(() => formAction(formData));
        },
      }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("add", { count: picked.size })}
      submitPending={pending}
      submitDisabled={picked.size === 0}
    >
      <div className="@container flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
        {entries.length > SEARCH_FROM ? (
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-text-muted" aria-hidden />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("search")}
              placeholder={t("search")}
              className="ps-9"
            />
          </div>
        ) : null}
        {free.length > 1 ? (
          <Button
            type="button"
            variant="ghost"
            className="h-11 self-start px-2 md:h-9"
            onClick={() => toggle(free.map((entry) => entry.value), !allPicked)}
          >
            {allPicked ? t("clear") : t("all", { number: formatNumber(free.length, locale) })}
          </Button>
        ) : null}
        {shown.length === 0 ? <p className="py-4 text-center text-sm text-text-muted">{t("noMatches")}</p> : null}
        <ul className="grid gap-x-3 @md:grid-cols-2">
          {shown.map((entry) => {
            const id = `pick-${kind}-${entry.value}`;
            return (
              <li key={entry.value}>
                <label
                  htmlFor={id}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-lg px-2 py-1 text-sm",
                    entry.added ? "text-text-muted" : "cursor-pointer text-text-primary hover:bg-surface-hover",
                  )}
                >
                  <Checkbox
                    id={id}
                    checked={entry.added || picked.has(entry.value)}
                    disabled={entry.added}
                    onCheckedChange={(checked) => toggle([entry.value], checked === true)}
                  />
                  <span className="min-w-0 flex-1 break-words">{entry.label}</span>
                  {entry.added ? <Badge variant="neutral">{t("added")}</Badge> : null}
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </DialogShell>
  );
}
