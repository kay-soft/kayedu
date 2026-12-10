import { getLocale, getTranslations } from "next-intl/server";

import { SessionWorkbooksCard } from "@/app/[locale]/(center)/sessions/[id]/session-workbooks-card";
import { VoidSaleButton } from "@/app/[locale]/(center)/workbooks/workbook-dialogs";
import { Badge } from "@/components/ui/badge";
import type { OfferedWorkbook, SessionWorkbookSaleLine } from "@/lib/db/session-workbooks";
import { formatMoney, formatNumber } from "@/lib/format";
import { sessionDisplayName } from "@/lib/session-label";
import { localDisplayName } from "@/lib/person-name";

/**
 * A workspace session's **Workbooks** (Z8, D-Z08 items 3–4; docs/04 §11.37):
 * the branch session card (`SessionWorkbooksCard` — what the session offers,
 * **Attach** / **Remove** for the owner, **Sell workbook** for a student or a
 * walk-in buying without attending), then the sales made at this session —
 * each with **Void** where the viewer may sell. Rendered inside the page's
 * workbook scope (the teacher's or the assistant's actions). Display only:
 * every action re-decides on the server.
 */
export async function WorkspaceSessionWorkbooks({
  sessionId,
  offered,
  attachable,
  sales,
  canManage,
  canSell,
  canView,
}: {
  sessionId: string;
  offered: OfferedWorkbook[];
  /** The workspace's active products this session doesn't offer yet (the owner's Attach). */
  attachable: { id: string; title: string; kind: "WORKBOOK" | "CODE" }[];
  sales: SessionWorkbookSaleLine[];
  canManage: boolean;
  canSell: boolean;
  /** A title opens the product's page (the owner). */
  canView: boolean;
}) {
  const [t, locale] = await Promise.all([getTranslations("WorkspaceSession.workbooks"), getLocale()]);
  return (
    <div className="flex flex-col gap-4">
      <SessionWorkbooksCard
        sessionId={sessionId}
        offered={offered.map(({ id, title, price, onHand, active, source, buyerRule, classGroup, kind }) => ({
          id,
          title,
          price,
          onHand,
          active,
          source,
          buyerRule,
          className: classGroup ? sessionDisplayName(locale, { classGroup }) : null,
          kind,
        }))}
        attachable={attachable.map((row) => ({ value: row.id, label: row.title, kind: row.kind }))}
        methods={[]}
        canManage={canManage}
        canSell={canSell}
        canView={canView}
      />
      {sales.length > 0 ? (
        <section className="flex flex-col gap-2 border-t border-border-subtle pt-3">
          <h3 className="text-xs font-medium text-text-secondary">{t("salesTitle")}</h3>
          <ul className="flex flex-col gap-2">
            {sales.map((sale) => {
              const buyer = sale.student ? localDisplayName(sale.student, sale.student.user, locale) : sale.buyerName ?? t("walkIn");
              const struck = sale.voided ? "line-through text-text-secondary" : "";
              return (
                <li key={sale.saleId} className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className={`break-words text-sm font-medium text-text-primary ${struck}`}>{sale.title}</p>
                      <p className="text-xs text-text-secondary">
                        {t("saleLine", {
                          buyer,
                          count: sale.quantity,
                          countLabel: formatNumber(sale.quantity, locale),
                        })}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`text-sm font-semibold tabular-nums text-text-primary ${struck}`}>
                        {formatMoney(sale.amount, locale)}
                      </span>
                      {sale.voided ? <Badge variant="danger">{t("voided")}</Badge> : null}
                    </div>
                  </div>
                  {canSell && !sale.voided ? (
                    <div className="flex sm:justify-end">
                      <VoidSaleButton saleId={sale.saleId} kind={sale.kind} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
