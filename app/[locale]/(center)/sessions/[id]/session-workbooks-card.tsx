"use client";

import { useState } from "react";
import { BookOpen, Plus, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useWorkbookScope, WorkbookScopeFields } from "@/app/[locale]/(center)/workbooks/workbook-scope";
import { SessionSellButton, type Option } from "@/app/[locale]/(center)/workbooks/workbook-dialogs";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Link } from "@/lib/i18n/navigation";
import { formatMoney, formatNumber } from "@/lib/format";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_WORKBOOK_STATE, type WorkbookBuyerRuleValue, type WorkbookKindValue } from "@/lib/validation/workbooks";

export type SessionWorkbookRow = {
  id: string;
  title: string;
  price: number;
  onHand: number;
  active: boolean;
  /** `class`: the class's own; `session`: attached to this session only. */
  source: "class" | "session";
  /** Z6 — who may buy, and the class the Sell dialog's warning names. */
  buyerRule: WorkbookBuyerRuleValue;
  className: string | null;
  /** Z7 — a workbook, or a codes product (its page is under Codes). */
  kind: WorkbookKindValue;
};

/** A product the session could attach, with its kind (Z7: a codes product reads "· Codes"). */
type AttachOption = Option & { kind: WorkbookKindValue };

/**
 * The session page's **Workbooks** card (Y14, D-Y14 items 1 and 3; docs/04
 * §11.45): the workbooks this session offers — its class's own and those
 * attached to it alone — with price and copies on hand; **Attach** a
 * workbook to this one session and **Remove** an attached one
 * (`workbook.manage`); and **Sell workbook** (`workbook.sell`) for a student
 * or a walk-in buying without attending — Y13's Sell dialog, the sale linked
 * to the session. Every action re-checks its permission and the session on
 * the server; while the session is closed, cancelled or moved the card is a
 * read-only list.
 *
 * Z6 (D-Z06): a workbook that ran out shows **Out of stock** (it went
 * inactive at 0), and one limited to its class shows the rule.
 *
 * Z7 (D-Z07 item 5): a codes product is listed, attached and sold here like a
 * workbook, badged **Codes**; its title opens its page under Codes, and the
 * Sell dialog's done screen shows the codes the sale handed out.
 */
export function SessionWorkbooksCard({
  sessionId,
  offered,
  attachable,
  methods,
  canManage,
  canSell,
  canView,
}: {
  sessionId: string;
  offered: SessionWorkbookRow[];
  /** The branch's active workbooks (and codes products) this session doesn't offer yet. */
  attachable: AttachOption[];
  methods: Option[];
  canManage: boolean;
  canSell: boolean;
  /** `workbook.view`: a title opens the workbook's page. */
  canView: boolean;
}) {
  const t = useTranslations("Workbooks.sessionCard");
  const locale = useLocale();
  // Z8 (D-Z08 item 3): a branch’s routes and actions, or a workspace’s (the scope).
  const { productHref } = useWorkbookScope();
  const choices = offered
    .filter((workbook) => workbook.active && workbook.onHand > 0)
    .map((workbook) => ({
      id: workbook.id,
      title: workbook.title,
      unitPrice: workbook.price,
      onHand: workbook.onHand,
      buyerRule: workbook.buyerRule,
      className: workbook.className,
      kind: workbook.kind,
    }));

  return (
    <div className="flex flex-col gap-3">
      {offered.length === 0 ? (
        <p className="text-sm text-text-muted">{canManage ? t("emptyManage") : t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {offered.map((workbook) => (
            <li
              key={workbook.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
            >
              <div className="flex min-w-0 items-start gap-2">
                <BookOpen className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-medium break-words text-text-primary">
                    {canView && productHref ? (
                      <Link
                        href={productHref(workbook.kind, workbook.id)}
                        className="rounded-sm text-brand focus-ring hover:underline"
                      >
                        {workbook.title}
                      </Link>
                    ) : (
                      workbook.title
                    )}
                  </p>
                  <p className="text-xs text-text-secondary">
                    {t(workbook.kind === "CODE" ? "metaCodes" : "meta", {
                      price: formatMoney(workbook.price, locale),
                      onHand: formatNumber(workbook.onHand, locale),
                    })}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {workbook.kind === "CODE" ? <Badge variant="neutral">{t("codes")}</Badge> : null}
                <Badge variant="neutral">{workbook.source === "class" ? t("fromClass") : t("thisSession")}</Badge>
                {workbook.buyerRule !== "ANYONE" ? (
                  <Badge variant="neutral">{t(`rule.${workbook.buyerRule}`)}</Badge>
                ) : null}
                {!workbook.active ? (
                  workbook.onHand < 1 ? (
                    <Badge variant="danger">{t("outOfStock")}</Badge>
                  ) : (
                    <Badge variant="neutral">{t("inactive")}</Badge>
                  )
                ) : null}
                {canManage && workbook.source === "session" ? (
                  <DetachButton sessionId={sessionId} workbookId={workbook.id} title={workbook.title} />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canManage && attachable.length > 0 ? <AttachForm sessionId={sessionId} options={attachable} /> : null}

      {canSell ? (
        <div className="flex flex-col gap-1">
          <SessionSellButton sessionId={sessionId} choices={choices} methods={methods} />
          <p className="text-xs text-text-muted">{choices.length === 0 ? t("nothingToSell") : t("sellHint")}</p>
        </div>
      ) : null}
    </div>
  );
}

function AttachForm({ sessionId, options }: { sessionId: string; options: AttachOption[] }) {
  const t = useTranslations("Workbooks.sessionCard");
  const tErrors = useTranslations("Workbooks.errors");
  const locale = useLocale();
  const [workbookId, setWorkbookId] = useState(options[0]?.value ?? "");
  const [state, formAction] = useGuardedActionState(useWorkbookScope().link, IDLE_WORKBOOK_STATE);
  useActionFeedback(state, { success: t("attached") });

  return (
    <form action={formAction} className="flex flex-col gap-2 border-t border-border-subtle pt-3">
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="intent" value="attach" />
      <label htmlFor="session-attach-workbook" className="text-xs font-medium text-text-secondary">
        {t("attachLabel")}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select
          id="session-attach-workbook"
          name="workbookId"
          value={workbookId}
          onValueChange={setWorkbookId}
          options={options.map((option) => ({
            value: option.value,
            label: option.kind === "CODE" ? t("attachCodesOption", { title: option.label }) : option.label,
          }))}
        />
        <SubmitButton variant="outline" className="w-full sm:w-auto">
          <Plus className="size-4" aria-hidden />
          {t("attach")}
        </SubmitButton>
      </div>
      <p className="text-xs text-text-muted">{t("attachHint")}</p>
      {state.error ? <FormMessage>{tErrors.has(state.error) ? tErrors(state.error) : tErrors("failed")}</FormMessage> : null}
    </form>
  );
}

function DetachButton({ sessionId, workbookId, title }: { sessionId: string; workbookId: string; title: string }) {
  const t = useTranslations("Workbooks.sessionCard");
  const tErrors = useTranslations("Workbooks.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(useWorkbookScope().link, IDLE_WORKBOOK_STATE);
  useActionFeedback(state, {
    success: t("detached"),
    error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("failed")),
  });

  return (
    <form action={formAction}>
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="workbookId" value={workbookId} />
      <input type="hidden" name="intent" value="detach" />
      <SubmitButton variant="ghost" className="h-11 px-3 md:h-10">
        <X className="size-4" aria-hidden />
        {t("remove")}
        {/* Which one, for a screen reader (the visible label is the same on every row). */}
        <span className="sr-only">{title}</span>
      </SubmitButton>
    </form>
  );
}
