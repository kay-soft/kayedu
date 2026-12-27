"use client";

import { useState } from "react";
import { Plus, Split, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { formatMoney, formatNumber } from "@/lib/format";
import { MAX_PAID_WITH_PARTS, parseEgpToPiastres, piastresToInputValue } from "@/lib/money";
import { cn } from "@/lib/utils";
import { PAID_WITH_FIELD, defaultPayoutMethodId, paidWithValue } from "@/lib/validation/paid-with";

type Row = { key: number; method: string; amount: string };

/**
 * One method for the whole amount, or a split. With two methods the second
 * amount follows the first (what is left), so "10,000 in cash, the rest on
 * InstaPay" is one number to type. From three, each is typed, and the line
 * under them says what is still to divide.
 *
 * BUG1B: "Change payment method" uses it too. `current` is how the money is
 * recorded: nothing is chosen for the person, and a split opens as it is.
 */
export function PaidWithFields({
  methods,
  total,
  error,
  onEdit,
  label,
  current,
  mayDivide = true,
}: {
  methods: PaymentMethodOption[];
  total: number;
  /** In words. */
  error: string | null;
  onEdit: () => void;
  label?: string;
  current?: readonly { paymentMethodId: string; amount: number }[];
  /** Only a teacher's pay for sessions may be in several methods. */
  mayDivide?: boolean;
}) {
  const t = useTranslations("PaidWith");
  const locale = useLocale();
  const [single, setSingle] = useState(() => (current ? "" : defaultPayoutMethodId(methods)));
  const [rows, setRows] = useState<Row[] | null>(() =>
    mayDivide && current && current.length > 1
      ? current.map((part, key) => ({
          key,
          method: methods.some((method) => method.id === part.paymentMethodId) ? part.paymentMethodId : "",
          amount: piastresToInputValue(part.amount),
        }))
      : null,
  );
  const [nextKey, setNextKey] = useState(() => Math.max(2, current?.length ?? 0));
  const heading = label ?? t("label");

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
        {error ? <FormMessage>{error}</FormMessage> : null}
        <Field id="paid-with" label={heading}>
          <Select
            id="paid-with"
            value={single}
            placeholder={t("choose")}
            onValueChange={(value) => {
              onEdit();
              setSingle(value);
            }}
            options={methods.map((method) => ({ value: method.id, label: method.name }))}
          />
        </Field>
        {mayDivide && methods.length > 1 ? (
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
      <legend className="mb-2 text-sm font-medium text-text-primary">{heading}</legend>
      <input
        type="hidden"
        name={PAID_WITH_FIELD}
        value={paidWithValue(rows.map((row) => ({ method: row.method, amount: row.amount })))}
      />
      {error ? <FormMessage>{error}</FormMessage> : null}
      <ul className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <li key={row.key} className="flex items-center gap-2">
            <Select
              className="min-w-0 flex-1"
              aria-label={t("method", { number: formatNumber(index + 1, locale) })}
              value={row.method}
              placeholder={t("choose")}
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
