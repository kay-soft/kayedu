"use client";

import { useTranslations } from "next-intl";

import { FormMessage } from "@/components/shared/form-message";
import type { ClassActionState } from "@/lib/validation/classes";

type Sessions = ClassActionState["sessions"];

/**
 * What a class write did to the class's sessions (R4), as the toast says it
 * (UP1): created, removed, moved to the new teacher or rooms, cancelled, and
 * (SYS) how many took a new price. Null when the answer carries none.
 */
export function useSessionSyncWords(): (sessions?: Sessions) => string | null {
  const t = useTranslations("Classes.sessionsSync");
  return (sessions) => {
    if (!sessions) return null;
    const parts = [
      sessions.created > 0 ? t("created", { count: sessions.created }) : null,
      sessions.deleted > 0 ? t("deleted", { count: sessions.deleted }) : null,
      sessions.updated > 0 ? t("updated", { count: sessions.updated }) : null,
      sessions.cancelled ? t("cancelled", { count: sessions.cancelled }) : null,
      sessions.repriced ? t("repriced", { count: sessions.repriced }) : null,
    ].filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(" · ") : t("unchanged");
  };
}

/**
 * What stays on the page after the toast, in amber: how many upcoming sessions
 * were **kept** because they already carry records or custom changes ("3
 * upcoming sessions were kept…"), and how many kept their old price (they
 * already hold a payment). The class page lists the kept ones.
 */
export function SessionSyncNotice({ sessions }: { sessions?: Sessions }) {
  const t = useTranslations("Classes.sessionsSync");
  if (!sessions || (sessions.kept === 0 && !sessions.priceKept)) return null;

  return (
    <div className="flex flex-col gap-2">
      {sessions.kept > 0 ? (
        <FormMessage tone="warning">{t("kept", { count: sessions.kept })}</FormMessage>
      ) : null}
      {sessions.priceKept ? (
        <FormMessage tone="warning">{t("priceKept", { count: sessions.priceKept })}</FormMessage>
      ) : null}
    </div>
  );
}
