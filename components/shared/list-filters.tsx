"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";

import { DialogShell } from "@/components/shared/dialog-shell";
import { FilterBar } from "@/components/shared/filter-bar";
import { LinkButton } from "@/components/shared/link-button";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

/**
 * A list's filter row that becomes a sheet on a phone (Y7, docs/04 §5
 * "Filter row"). From `md` the fields sit inline in the one `FilterBar`
 * (T4 soft URL state: every change updates the results in place). Below
 * `md` they move into a full-screen sheet opened by a **Filters** button that
 * shows how many filters are on; each change still applies at once behind
 * the sheet, and **Done** closes it. **Reset filters** (shown only while a
 * filter is on) is a `SoftLink` to the list without its filters.
 *
 * `fields(idPrefix)` draws the controls twice — inline and in the sheet —
 * so each copy gets its own ids.
 */
export function ListFilters({
  fields,
  activeCount,
  resetHref,
  labels,
}: {
  fields: (idPrefix: string) => ReactNode;
  /** How many filters differ from the defaults — the button's count and whether Reset shows. */
  activeCount: number;
  /** The list without its filters (a search may stay). */
  resetHref: string;
  labels: { open: string; title: string; done: string; reset: string };
}) {
  const [open, setOpen] = useState(false);
  const reset =
    activeCount > 0 ? (
      <LinkButton href={resetHref} variant="ghost" soft className="w-full sm:w-auto" onClick={() => setOpen(false)}>
        {labels.reset}
      </LinkButton>
    ) : null;

  return (
    <>
      <div className="hidden md:block">
        <FilterBar>
          {fields("filters")}
          {reset}
        </FilterBar>
      </div>

      <div className="md:hidden">
        <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setOpen(true)}>
          <SlidersHorizontal className="size-4" aria-hidden />
          {labels.open}
          {activeCount > 0 ? <span className="tabular-nums text-text-secondary">· {activeCount}</span> : null}
        </Button>
        <DialogShell open={open} onOpenChange={setOpen} title={labels.title} cancelLabel={labels.done}>
          <div className="flex flex-col gap-4">
            <FilterBar>{fields("sheet-filters")}</FilterBar>
            {reset}
          </div>
        </DialogShell>
      </div>
    </>
  );
}

/**
 * A switch inside a filter form (U2's "Show moved", Y7's "Current only"):
 * changing it re-submits the form, from an effect once the new value is
 * rendered. The value travels in a hidden field that is always present —
 * "on", or empty when off — because the soft filter form keeps any param a
 * submit does not mention (`mergeFilterParams`): a switch that posted nothing
 * when off would leave `?name=on` in the URL. The whole label row is the 44px
 * target; the switch itself is 24px tall.
 */
export function FilterSwitch({ name, defaultChecked, label }: { name: string; defaultChecked: boolean; label: string }) {
  const [checked, setChecked] = useState(defaultChecked);
  const rowRef = useRef<HTMLLabelElement>(null);
  const pendingSubmit = useRef(false);

  useEffect(() => {
    if (!pendingSubmit.current) return;
    pendingSubmit.current = false;
    rowRef.current?.closest("form")?.requestSubmit();
  }, [checked]);

  return (
    <label ref={rowRef} className="flex min-h-11 w-fit cursor-pointer items-center gap-3 text-sm text-text-primary">
      <input type="hidden" name={name} value={checked ? "on" : ""} />
      <Switch
        checked={checked}
        onCheckedChange={(next) => {
          pendingSubmit.current = true;
          setChecked(next);
        }}
      />
      {label}
    </label>
  );
}
