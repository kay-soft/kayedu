"use client";

import { useState } from "react";
import { BadgePercent, Pencil, RotateCcw, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  DiscountDialog,
  EMPTY_DISCOUNT_DRAFT,
  draftFromDiscount,
  type DiscountBearerValue,
  type DiscountDraft,
  type DiscountKindValue,
} from "@/components/center/discount-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney, formatNumber, formatPercent } from "@/lib/format";

/** A session-wide discount as the page passes it (lib/db/discounts.ts `SessionDiscountView`). */
export type SessionDiscountProp = {
  kind: DiscountKindValue;
  /** A whole percent, or piastres. */
  value: number;
  bearer: DiscountBearerValue;
  /** SPLIT entered as an amount (or set before Z5), piastres. */
  branchPart: number | null;
  /** Z5 (D-Z05 item 1) — SPLIT entered as a percent: the branch's share of the discount. */
  branchPercent: number | null;
  reason: string;
};

/** What a payment form needs to offer a discount (D-Y11 items 5–7). */
export type PaymentDiscountSetup = {
  sessionId: string;
  /** The session's discount, pre-filled on every payment (source SESSION). */
  sessionDiscount: SessionDiscountProp | null;
  /** The session discount's stamp as read with the page ("" = never set). */
  stamp: string;
  /** `payment.discount`: enter one, or change / remove the session's for this student. */
  canDiscount: boolean;
};

/** "20%" or "EGP 20.00" — a discount's value as entered. */
export function useDiscountValueLabel() {
  const locale = useLocale();
  return (kind: DiscountKindValue, value: number) =>
    kind === "PERCENT" ? `${formatNumber(value, locale)}%` : formatMoney(value, locale);
}

/**
 * Who bears a session discount, in words: "the branch bears it", or for a
 * split the branch's part as entered (Z5) — "split, the branch bears 25% of it".
 */
export function useDiscountBearerLabel() {
  const t = useTranslations("Discounts");
  const locale = useLocale();
  return (discount: Pick<SessionDiscountProp, "bearer" | "branchPart" | "branchPercent">) => {
    if (discount.bearer !== "SPLIT") return t(`bearerShort.${discount.bearer}`);
    if (discount.branchPercent !== null) {
      return t("bearerSplitPercent", { percent: formatPercent(discount.branchPercent, locale) });
    }
    if (discount.branchPart !== null) {
      return t("bearerSplitAmount", { amount: formatMoney(discount.branchPart, locale) });
    }
    return t("bearerShort.SPLIT");
  };
}

type Mode = "session" | "none" | "custom";

/**
 * The discount line of a payment form (Y11, D-Y11 items 5–6; docs/04 §11.42):
 * the session's discount when one is set (pre-filled), this student's own
 * when staff entered one, or a **Discount** button. Everything it decides
 * travels as hidden fields in the surrounding form — `discountMode`,
 * `discountStamp` and, for this student's own, what was typed — and the
 * server computes every amount when the payment is recorded
 * (lib/db/payments.ts `recordPayment`). Nothing is written by the dialog.
 *
 * Without `payment.discount` the session's discount shows as it is (no
 * Change / Remove) and no Discount button is offered; the server refuses a
 * forged choice regardless.
 */
export function PaymentDiscountControl({
  setup,
  onDialogOpenChange,
}: {
  setup: PaymentDiscountSetup;
  /** The confirm panel pauses its Enter / Escape keys while the dialog is open. */
  onDialogOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations("Discounts");
  const locale = useLocale();
  const valueLabel = useDiscountValueLabel();
  const sessionBearerLabel = useDiscountBearerLabel();
  const { sessionDiscount, canDiscount } = setup;
  const [mode, setMode] = useState<Mode>("session");
  const [custom, setCustom] = useState<{ draft: DiscountDraft; amount: number } | null>(null);
  const [open, setOpenState] = useState(false);

  const setOpen = (next: boolean) => {
    setOpenState(next);
    onDialogOpenChange?.(next);
  };

  const sessionActive = mode === "session" && sessionDiscount !== null;
  if (!canDiscount && !sessionDiscount) {
    return <input type="hidden" name="discountStamp" value={setup.stamp} />;
  }

  // Opening "Change" starts from what applies now: this student's own, or the session's.
  const initial: DiscountDraft =
    custom?.draft ?? (sessionDiscount ? draftFromDiscount(sessionDiscount, "") : EMPTY_DISCOUNT_DRAFT);

  const bearerLabel = (bearer: DiscountBearerValue) => t(`bearerShort.${bearer}`);

  return (
    <div className="flex flex-col gap-1.5">
      <input type="hidden" name="discountMode" value={mode} />
      <input type="hidden" name="discountStamp" value={setup.stamp} />
      {mode === "custom" && custom ? (
        <>
          <input type="hidden" name="discountKind" value={custom.draft.kind} />
          <input type="hidden" name="discountValue" value={custom.draft.value} />
          <input type="hidden" name="discountBearer" value={custom.draft.bearer} />
          <input type="hidden" name="discountSplitKind" value={custom.draft.bearer === "SPLIT" ? custom.draft.splitKind : ""} />
          <input type="hidden" name="discountBranchPart" value={custom.draft.bearer === "SPLIT" ? custom.draft.branchPart : ""} />
          <input type="hidden" name="discountReason" value={custom.draft.reason} />
        </>
      ) : null}

      {mode === "custom" && custom ? (
        <DiscountLine
          label={t("control.custom", {
            amount: formatMoney(custom.amount, locale),
            bearer: bearerLabel(custom.draft.bearer),
          })}
          badgeLabel={t("badgeLabel", { amount: formatMoney(custom.amount, locale) })}
        >
          <LineButton icon={<Pencil className="size-4" aria-hidden />} onClick={() => setOpen(true)}>
            {t("control.edit")}
          </LineButton>
          <LineButton
            icon={<X className="size-4" aria-hidden />}
            onClick={() => {
              setCustom(null);
              // Removing this student's own leaves the session's removed too, when one is set.
              setMode(sessionDiscount ? "none" : "session");
            }}
          >
            {t("control.remove")}
          </LineButton>
        </DiscountLine>
      ) : sessionActive ? (
        <DiscountLine
          label={t("control.session", {
            value: valueLabel(sessionDiscount.kind, sessionDiscount.value),
            bearer: sessionBearerLabel(sessionDiscount),
          })}
          badgeLabel={t("sessionBadgeLabel", { value: valueLabel(sessionDiscount.kind, sessionDiscount.value) })}
        >
          {canDiscount ? (
            <>
              <LineButton icon={<Pencil className="size-4" aria-hidden />} onClick={() => setOpen(true)}>
                {t("control.change")}
              </LineButton>
              <LineButton icon={<X className="size-4" aria-hidden />} onClick={() => setMode("none")}>
                {t("control.remove")}
              </LineButton>
            </>
          ) : null}
        </DiscountLine>
      ) : mode === "none" && sessionDiscount ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
          <p className="min-w-0 text-sm text-text-secondary">{t("control.removed")}</p>
          <div className="flex flex-wrap gap-1">
            <LineButton icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => setMode("session")}>
              {t("control.restore")}
            </LineButton>
            <LineButton icon={<BadgePercent className="size-4" aria-hidden />} onClick={() => setOpen(true)}>
              {t("button")}
            </LineButton>
          </div>
        </div>
      ) : canDiscount ? (
        <Button
          type="button"
          variant="outline"
          className="h-11 self-start px-4"
          onClick={() => setOpen(true)}
        >
          <BadgePercent className="size-4" aria-hidden />
          {t("button")}
        </Button>
      ) : null}

      {canDiscount ? (
        <DiscountDialog
          open={open}
          onOpenChange={setOpen}
          sessionId={setup.sessionId}
          title={t("dialog.paymentTitle")}
          description={t("dialog.paymentDescription")}
          initial={initial}
          onApply={(draft, amount) => {
            setCustom({ draft, amount });
            setMode("custom");
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function DiscountLine({
  label,
  badgeLabel,
  children,
}: {
  label: string;
  badgeLabel: string;
  children?: React.ReactNode;
}) {
  const t = useTranslations("Discounts");
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/30 bg-success-bg px-3 py-2">
      <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-success-fg">
        <Badge variant="success" aria-label={badgeLabel}>
          {t("badge")}
        </Badge>
        <span className="min-w-0 break-words">{label}</span>
      </p>
      {children ? <div className="flex flex-wrap gap-1">{children}</div> : null}
    </div>
  );
}

function LineButton({
  icon,
  onClick,
  children,
}: {
  icon: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-text-secondary transition-ui focus-ring hover:bg-surface-hover hover:text-text-primary md:h-10"
    >
      {icon}
      {children}
    </button>
  );
}
