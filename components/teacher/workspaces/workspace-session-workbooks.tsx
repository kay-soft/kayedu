import { getLocale, getTranslations } from "next-intl/server";

import { MethodRecord, type ChangeMethodScope } from "@/components/center/change-method";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { SessionWorkbooksCard } from "@/components/workbooks/session-workbooks-card";
import { VoidSaleButton } from "@/components/workbooks/workbook-dialogs";
import { Badge } from "@/components/ui/badge";
import type { OfferedWorkbook, SessionWorkbookSaleLine } from "@/lib/db/session-workbooks";
import { formatMoney, formatNumber } from "@/lib/format";
import type { RowMethod } from "@/lib/method-correction";
import { buyerRuleValue } from "@/lib/validation/workbooks";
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
  changeMethod,
}: {
  sessionId: string;
  offered: OfferedWorkbook[];
  /** The workspace's active products this session doesn't offer yet (the owner's Attach). */
  attachable: { id: string; title: string }[];
  sales: SessionWorkbookSaleLine[];
  canManage: boolean;
  canSell: boolean;
  /** A title opens the product's page (the owner). */
  canView: boolean;
  /** BUG1B — each sale's method: what it was, and the way to change it. */
  changeMethod: { sales: Map<string, RowMethod>; methods: PaymentMethodOption[]; scope: ChangeMethodScope; timeZone: string };
}) {
  const [t, locale] = await Promise.all([getTranslations("WorkspaceSession.workbooks"), getLocale()]);
  return (
    <div className="flex flex-col gap-4">
      <SessionWorkbooksCard
        sessionId={sessionId}
        offered={offered.map(({ id, title, price, onHand, active, source, buyerRule }) => ({
          id,
          title,
          price,
          onHand,
          active,
          source,
          buyerRule: buyerRuleValue(buyerRule),
        }))}
        attachable={attachable.map((row) => ({ value: row.id, label: row.title }))}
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
                  <MethodRecord
                    method={changeMethod.sales.get(sale.saleId)!}
                    methods={changeMethod.methods}
                    about={buyer}
                    timeZone={changeMethod.timeZone}
                    scope={changeMethod.scope}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
