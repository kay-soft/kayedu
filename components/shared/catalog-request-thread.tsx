import type { CatalogRequestStatus } from "@prisma/client";
import { useLocale, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { catalogLabel } from "@/lib/catalog";
import type { CatalogRequestView } from "@/lib/db/catalog-requests";
import { formatDateTime } from "@/lib/format";

const TONE = {
  WAITING: "warning",
  CHANGES_ASKED: "info",
  ADDED: "success",
  REJECTED: "danger",
} as const satisfies Record<CatalogRequestStatus, string>;

export function CatalogRequestStatusBadge({ status }: { status: CatalogRequestStatus }) {
  const t = useTranslations("CatalogRequests");
  return <Badge variant={TONE[status]}>{t(`status.${status}`)}</Badge>;
}

/**
 * The whole exchange on one request (BUG4, note 18): what the branch asked for
 * each time, and what KayEdu answered — the same lines on both sides. It says
 * "the branch" and "KayEdu", never who.
 */
export function CatalogRequestThread({ request, timeZone }: { request: CatalogRequestView; timeZone: string }) {
  const t = useTranslations("CatalogRequests");
  const locale = useLocale();
  return (
    <ol className="flex flex-col gap-3 border-s-2 border-border ps-3">
      {request.entries.map((entry) => (
        <li key={entry.id} className="flex min-w-0 flex-col gap-0.5 text-sm">
          <span className="font-medium text-text-primary">{t(`steps.${entry.step}`)}</span>
          {entry.kind && entry.nameEn && entry.nameAr ? (
            <span className="break-words text-text-secondary">
              {t(`kinds.${entry.kind}`)} · <bdi>{catalogLabel(locale, { nameEn: entry.nameEn, nameAr: entry.nameAr })}</bdi> (
              <bdi>{locale === "ar" ? entry.nameEn : entry.nameAr}</bdi>)
            </span>
          ) : null}
          {entry.message ? <span className="break-words whitespace-pre-line text-text-secondary">{entry.message}</span> : null}
          <time dateTime={entry.createdAt.toISOString()} className="text-xs text-text-muted">
            {formatDateTime(entry.createdAt, locale, timeZone)}
          </time>
        </li>
      ))}
    </ol>
  );
}
