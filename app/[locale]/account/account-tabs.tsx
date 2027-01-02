"use client";

import { useEffect, useState, useTransition, type MouseEvent } from "react";
import { useTranslations } from "next-intl";

import { SoftLink } from "@/components/shared/soft-link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { accountTabLabel, accountTabPath, tabOfSection, type AccountTab, type OfferTab } from "@/lib/account-tabs";
import { hasTypedData } from "@/lib/client/form-draft";
import { guardBack } from "@/lib/client/leave-guard";
import { useRouter } from "@/lib/i18n/navigation";
import type { AccountOrigin } from "@/lib/routes";
import { useReportUrlPending } from "@/lib/ui/url-pending";
import { cn } from "@/lib/utils";

/** A click that opens another browser tab leaves this page, and what is typed on it, alone. */
function opensElsewhere(event: MouseEvent): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/**
 * Account's row of tabs (BUG9, note 44, D-BUG9-6 … -8; docs/04 §11.20). The tab
 * is in the address (`?tab=`), so Back works, a link can name one and a reload
 * stays on it. Pills from `sm`; a phone gets the same choice as a menu, as the
 * request queues do (`QueueTabs`).
 *
 * - **An old link to a section** (`/account#premium`) opens the tab it stands in:
 *   the browser never sends an anchor to the server, so this looks once on
 *   arrival, and again when the anchor changes.
 * - **Something typed is asked about** before another tab takes its place, by a
 *   pill, the menu or the browser's Back.
 */
export function AccountTabs({
  tabs,
  offers,
  active,
  from,
}: {
  tabs: readonly AccountTab[];
  /** UP1: the two tabs that read "Join as …" for this person. */
  offers: readonly OfferTab[];
  active: AccountTab;
  from?: AccountOrigin;
}) {
  const t = useTranslations("Account.tabs");
  const router = useRouter();
  // The section dims while the next one loads, for the menu too (`SoftLink` does it for a pill).
  const [pending, startTransition] = useTransition();
  useReportUrlPending(pending);
  /** What the person was about to do when they were asked. */
  const [leave, setLeave] = useState<(() => void) | null>(null);

  useEffect(() => {
    function openSection() {
      const { hash } = window.location;
      const tab = tabOfSection(hash.slice(1), tabs);
      if (tab && tab !== active) router.replace(accountTabPath(tab, { from }) + hash);
    }
    openSection();
    window.addEventListener("hashchange", openSection);
    return () => window.removeEventListener("hashchange", openSection);
  }, [tabs, active, from, router]);

  useEffect(() => guardBack(window, { typed: hasTypedData, ask: (go) => setLeave(() => go) }), []);

  function open(tab: AccountTab) {
    if (tab === active) return;
    const go = () => startTransition(() => router.push(accountTabPath(tab, { from }), { scroll: false }));
    if (hasTypedData()) setLeave(() => go);
    else go();
  }

  return (
    <>
      <nav aria-label={t("label")} className="hidden flex-wrap gap-2 sm:flex">
        {tabs.map((tab) => (
          <SoftLink
            key={tab}
            href={accountTabPath(tab, { from })}
            aria-current={tab === active ? "page" : undefined}
            onClick={(event) => {
              if (opensElsewhere(event) || (tab !== active && !hasTypedData())) return;
              event.preventDefault();
              open(tab);
            }}
            className={cn(
              "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-ui-fast focus-ring",
              tab === active
                ? "border-brand bg-brand text-brand-foreground"
                : "border-border bg-surface text-text-secondary hover:border-brand hover:text-text-primary",
            )}
          >
            {t(accountTabLabel(tab, offers))}
          </SoftLink>
        ))}
      </nav>

      <div className="sm:hidden">
        <Select
          aria-label={t("label")}
          value={active}
          onValueChange={(next) => {
            const tab = tabs.find((each) => each === next);
            if (tab) open(tab);
          }}
          options={tabs.map((tab) => ({ value: tab, label: t(accountTabLabel(tab, offers)) }))}
        />
      </div>

      <Dialog open={leave !== null} onOpenChange={(shown) => (shown ? undefined : setLeave(null))}>
        <DialogContent className="top-auto max-h-[85vh] rounded-t-xl">
          <DialogHeader>
            <DialogTitle>{t("leaveTitle")}</DialogTitle>
            <DialogDescription>{t("leaveDescription")}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse">
            <Button type="button" variant="outline" onClick={() => setLeave(null)}>
              {t("stay")}
            </Button>
            <Button
              type="button"
              variant="danger-solid"
              onClick={() => {
                setLeave(null);
                leave?.();
              }}
            >
              {t("leaveAnyway")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
