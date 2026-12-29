import { Fragment, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { AUDIT_LINES_SHOWN, type AuditDescription } from "@/lib/audit-sentence";
import { isolate } from "@/lib/audit-words";
import { formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";

/**
 * One audit row in words (BUG4, note 24; docs/04 §24): who, what, which
 * record — a link when the reader may open it — and from what to what, with
 * anything else the row holds under it. The words are `AuditSentences`; the
 * names were looked up while the page was read. Server-rendered on the branch's
 * trail and KayEdu's pages, so its texts are never sent to the browser.
 */
export function AuditSentence({ description, who }: { description: AuditDescription; who: string }) {
  const t = useTranslations("AuditSentences");
  const values = Object.fromEntries(Object.entries({ ...description.values, who }).map(([key, value]) => [key, isolate(value)]));
  const href = description.record?.href;
  return t.rich(description.key, {
    ...values,
    a: (chunks: ReactNode) =>
      href ? (
        <Link href={href} className="rounded-sm text-brand focus-ring hover:underline">
          {chunks}
        </Link>
      ) : (
        <Fragment>{chunks}</Fragment>
      ),
  });
}

/** What changed, or what the row holds, one line each. */
export function AuditLines({ description, locale }: { description: AuditDescription; locale: string }) {
  const t = useTranslations("AuditSentences");
  const { lines } = description;
  if (lines.length === 0) return null;
  const hidden = lines.length - AUDIT_LINES_SHOWN;
  return (
    <ul className="flex flex-col gap-0.5 text-xs text-text-secondary">
      {lines.slice(0, AUDIT_LINES_SHOWN).map((line, index) => {
        const field = line.label;
        const from = line.from === null ? null : isolate(line.from);
        const to = line.to === null ? null : isolate(line.to);
        return (
          <li key={index} className="break-words">
            {from !== null && to !== null
              ? t("line", { field, from, to })
              : to !== null
                ? t("lineSet", { field, to })
                : from !== null
                  ? t("lineCleared", { field, from })
                  : t("lineChanged", { field })}
          </li>
        );
      })}
      {hidden > 0 ? <li>{t("more", { n: formatNumber(hidden, locale) })}</li> : null}
    </ul>
  );
}
