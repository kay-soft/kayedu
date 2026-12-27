"use client";

import { useState, type ComponentProps } from "react";
import { Plus, Split, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { formatMoney, formatNumber } from "@/lib/format";
import { MAX_PAID_WITH_PARTS, paidWithParts, parseEgpToPiastres, piastresToInputValue } from "@/lib/money";
import { cn } from "@/lib/utils";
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
        <PaidWithFields methods={methods} total={total} error={refused} onEdit={() => setRefused(null)} />
      )}
    </ConfirmAction>
  );
}

type Row = { key: number; method: string; amount: string };

/**
 * One method for the whole amount, or a split. With two methods the second
 * amount follows the first (what is left), so "10,000 in cash, the rest on
 * InstaPay" is one number to type. From three, each is typed, and the line
 * under them says what is still to divide.
 */
function PaidWithFields({
  methods,
  total,
  error,
  onEdit,
}: {
  methods: PaymentMethodOption[];
  total: number;
  error: string | null;
  onEdit: () => void;
}) {
  const t = useTranslations("PaidWith");
  const tErrors = useTranslations("Settlements.errors");
  const locale = useLocale();
  const [single, setSingle] = useState(() => defaultPayoutMethodId(methods));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [nextKey, setNextKey] = useState(2);

  const change = (next: Row[] | null) => {
    onEdit();
    setRows(next);
  };
  const unused = (taken: readonly Row[]) => methods.find((method) => !taken.some((row) => row.method === method.id));
  const nameOf = (id: string) => methods.find((method) => method.id === id)?.name ?? "";

  if (!rows) {
    return (
      <div className="flex flex-col gap-3">
        <input type="hidden" name={PAID_WITH_FIELD} value={paidWithValue([{ method: single, amount: null }])} />
        {error ? <FormMessage>{tErrors(error)}</FormMessage> : null}
        <Field id="paid-with" label={t("label")}>
          <Select
            id="paid-with"
            value={single}
            onValueChange={(value) => {
              onEdit();
              setSingle(value);
            }}
            options={methods.map((method) => ({ value: method.id, label: method.name }))}
          />
        </Field>
        {methods.length > 1 ? (
          <Button
            type="button"
            variant="ghost"
            className="self-start"
            onClick={() => {
              const first = { key: 0, method: single, amount: "" };
              const second = unused([first]);
              change([first, { key: 1, method: second?.id ?? "", amount: "" }]);
            }}
          >
            <Split className="size-4" aria-hidden />
            {t("split")}
          </Button>
        ) : null}
      </div>
    );
  }

  const given = rows.reduce((sum, row) => sum + (parseEgpToPiastres(row.amount) ?? 0), 0);
  const left = total - given;

  const setAmount = (key: number, amount: string) => {
    const typed = parseEgpToPiastres(amount);
    change(
      rows.map((row) => {
        if (row.key === key) return { ...row, amount };
        // Two methods: the other one pays what is left.
        if (rows.length !== 2) return row;
        const rest = typed === null ? 0 : total - typed;
        return { ...row, amount: rest > 0 ? piastresToInputValue(rest) : "" };
      }),
    );
  };
  const remove = (key: number) => {
    const rest = rows.filter((row) => row.key !== key);
    if (rest.length > 1) return change(rest);
    setSingle(rest[0].method);
    change(null);
  };

  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 text-sm font-medium text-text-primary">{t("label")}</legend>
      <input
        type="hidden"
        name={PAID_WITH_FIELD}
        value={paidWithValue(rows.map((row) => ({ method: row.method, amount: row.amount })))}
      />
      {error ? <FormMessage>{tErrors(error)}</FormMessage> : null}
      <ul className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <li key={row.key} className="flex items-center gap-2">
            <Select
              className="min-w-0 flex-1"
              aria-label={t("method", { number: formatNumber(index + 1, locale) })}
              value={row.method}
              onValueChange={(method) => change(rows.map((other) => (other.key === row.key ? { ...other, method } : other)))}
              options={methods.map((method) => ({
                value: method.id,
                label: method.name,
                disabled: rows.some((other) => other.key !== row.key && other.method === method.id),
              }))}
            />
            <MoneyInput
              className="w-28 shrink-0 sm:w-36"
              aria-label={t("amountIn", { method: nameOf(row.method) })}
              placeholder={t("egp")}
              value={row.amount}
              onChange={(event) => setAmount(row.key, event.target.value)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("remove", { method: nameOf(row.method) })}
              onClick={() => remove(row.key)}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <p
        role="status"
        className={cn(
          "text-sm font-medium tabular-nums",
          left === 0 ? "text-success-fg" : left > 0 ? "text-text-secondary" : "text-danger-fg",
        )}
      >
        {left === 0
          ? t("exact", { amount: formatMoney(total, locale) })
          : left > 0
            ? t("left", { amount: formatMoney(left, locale) })
            : t("over", { amount: formatMoney(-left, locale) })}
      </p>
      <div className="flex flex-wrap gap-2">
        {rows.length < Math.min(methods.length, MAX_PAID_WITH_PARTS) ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              change([
                ...rows,
                { key: nextKey, method: unused(rows)?.id ?? "", amount: left > 0 ? piastresToInputValue(left) : "" },
              ]);
              setNextKey(nextKey + 1);
            }}
          >
            <Plus className="size-4" aria-hidden />
            {t("add")}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setSingle(rows[0].method);
            change(null);
          }}
        >
          {t("whole")}
        </Button>
      </div>
    </fieldset>
  );
}
