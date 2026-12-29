"use client";

import { useState, type ComponentProps } from "react";
import { useTranslations } from "next-intl";

import { PaidWithFields } from "@/components/center/paid-with-fields";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { paidWithParts } from "@/lib/money";
import { PAID_WITH_FIELD, defaultPayoutMethodId, paidWithField, paidWithValue } from "@/lib/validation/paid-with";

/**
 * A payout's confirmation (Pay teacher, Pay all, Mark paid on an older
 * settlement), asking **how it was paid** (BUG1, D-BUG1-2; docs/04 §11.43).
 * The answer is checked here with the server's own two rules before the dialog
 * closes, so parts a piastre off keep it open with what was typed; the server
 * checks again on its own total, whatever this sent.
 */
export function PayoutConfirm({
  methods,
  total,
  ...confirm
}: Omit<ComponentProps<typeof ConfirmAction>, "children" | "check"> & {
  methods: PaymentMethodOption[];
  /** Piastres: what the confirm shows and the parts must make. */
  total: number;
}) {
  const tErrors = useTranslations("Settlements.errors");
  const [refused, setRefused] = useState<string | null>(null);
  return (
    <ConfirmAction
      {...confirm}
      onOpen={() => setRefused(null)}
      check={(formData) => {
        // A legacy settlement of 0 hands nothing over: there is no method to ask for.
        if (total === 0) return true;
        const paidWith = paidWithField.safeParse(formData.get(PAID_WITH_FIELD));
        const split = paidWith.success ? paidWithParts(paidWith.data, total) : null;
        if (split?.ok) return true;
        setRefused(split ? split.error : (paidWith.error?.issues[0]?.message ?? "invalidParts"));
        return false;
      }}
    >
      {total === 0 ? (
        <input
          type="hidden"
          name={PAID_WITH_FIELD}
          value={paidWithValue([{ method: defaultPayoutMethodId(methods), amount: null }])}
        />
      ) : (
        <PaidWithFields methods={methods} total={total} error={refused ? tErrors(refused) : null} onEdit={() => setRefused(null)} />
      )}
    </ConfirmAction>
  );
}
