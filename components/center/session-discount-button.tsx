"use client";

import { useEffect, useState } from "react";
import { BadgePercent, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { setSessionDiscountAction } from "@/app/[locale]/(center)/sessions/actions";
import {
  DiscountDialog,
  EMPTY_DISCOUNT_DRAFT,
  draftFromDiscount,
  type DiscountDraft,
} from "@/components/center/discount-dialog";
import {
  useDiscountValueLabel,
  type SessionDiscountProp,
} from "@/components/center/payment-discount-control";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { notify } from "@/components/ui/toast";

import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { IDLE_SESSION_STATE, type SessionActionState } from "@/lib/validation/sessions";

/**
 * The session's discount badge (Y11, D-Y11 item 6): green while a
 * session-wide discount is set, its value in the accessible name.
 */
export function SessionDiscountBadge({ discount }: { discount: SessionDiscountProp }) {
  const t = useTranslations("Discounts");
  const valueLabel = useDiscountValueLabel();
  const value = valueLabel(discount.kind, discount.value);
  return (
    <Badge variant="success" aria-label={t("sessionBadgeLabel", { value })}>
      <BadgePercent className="size-3" aria-hidden />
      {t("sessionBadge", { value })}
    </Badge>
  );
}

/**
 * "Discount for this session" (Y11, D-Y11 item 6; docs/04 §11.42) —
 * `session.discount`. Opens the discount dialog; **Save** sets the
 * session-wide discount, **Remove** clears it. Every payment recorded in the
 * session afterwards starts with it (staff with `payment.discount` may change
 * or remove it for one student); a payment already recorded never changes.
 * The server validates everything again (`setSessionDiscountAction`).
 */
export function SessionDiscountButton({
  sessionId,
  discount,
  className,
  short,
}: {
  sessionId: string;
  discount: SessionDiscountProp | null;
  className?: string;
  /** On a card of small buttons: "Discount" / "Edit discount". */
  short?: boolean;
}) {
  const t = useTranslations("Discounts");
  const tErrors = useTranslations("Sessions.errors");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [state, formAction] = useGuardedActionState(
    async (previous: SessionActionState, formData: FormData) => {
      const next = await setSessionDiscountAction(previous, formData);
      if (next.status) setOpen(false);
      return next;
    },
    IDLE_SESSION_STATE,
  );

  useEffect(() => {
    if (state.status === "discountSet") notify("success", t("toast.set"));
    if (state.status === "discountCleared") notify("success", t("toast.cleared"));
  }, [state, t]);

  const initial: DiscountDraft = discount ? draftFromDiscount(discount, discount.reason) : EMPTY_DISCOUNT_DRAFT;

  const clearAction = (formData: FormData) => {
    formData.set("intent", "clear");
    formAction(formData);
  };

  return (
    <>
      <Button type="button" variant="outline" className={cn("h-11 px-4 max-sm:px-2 max-sm:leading-tight max-sm:whitespace-normal", className)}
        // UI1: the short word on a desk card, where the full one ran past the button; its name stays the full one.
        aria-label={short ? (discount ? t("sessionButtonEdit") : t("sessionButton")) : undefined}
        onClick={() => setOpen(true)}
      >
        <BadgePercent className="size-4" aria-hidden />
        {short ? t(discount ? "sessionButtonEditShort" : "button") : discount ? t("sessionButtonEdit") : t("sessionButton")}
      </Button>
      <DiscountDialog
        open={open}
        onOpenChange={setOpen}
        sessionId={sessionId}
        title={t("dialog.sessionTitle")}
        description={t("dialog.sessionDescription")}
        initial={initial}
        formAction={formAction}
        serverErrors={state.fieldErrors}
        hiddenFields={
          <>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="sessionId" value={sessionId} />
            <input type="hidden" name="intent" value="set" />
          </>
        }
        footer={
          <DialogFooter className="shrink-0 flex-col-reverse">
            {state.error ? <FormMessage className="sm:me-auto">{tErrors(state.error)}</FormMessage> : null}
            {discount ? (
              <Button
                type="submit"
                variant="outline"
                className="h-11 px-4 text-danger-fg sm:me-auto"
                formAction={clearAction}
                formNoValidate
                data-clear="true"
              >
                <Trash2 className="size-4" aria-hidden />
                {t("dialog.remove")}
              </Button>
            ) : null}
            <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setOpen(false)}>
              {t("dialog.cancel")}
            </Button>
            <SubmitButton>{t("dialog.save")}</SubmitButton>
          </DialogFooter>
        }
      />
    </>
  );
}
