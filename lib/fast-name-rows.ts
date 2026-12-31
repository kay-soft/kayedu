import type { RowMethod } from "./method-correction.ts";

/**
 * One fast name as its card shows it (ADD8, D-ADD8-5): the name, and its payment.
 * There is nothing else to show. Free of the database: both pages build it from
 * rows they have already read.
 */
export type FastNameRow = {
  id: string;
  /** The attendance row a payment is recorded on. */
  attendeeId: string;
  name: string;
  /** The payment that stands or, when there is none, the last one given back. A voided one is not shown. */
  payment: {
    id: string;
    amount: number;
    /** Frozen on the payment, never the method's name today. */
    methodLabel: string;
    refunded: boolean;
    /** Piastres off the price (0 = none). */
    discount: number;
    method: RowMethod;
  } | null;
};

type PaymentRecord = {
  id: string;
  amount: number;
  methodLabelSnapshot: string;
  voided: boolean;
  refunded: boolean;
  discountSnapshot: number;
};

/** `payments` newest first; `methodOf` holds each one's method, as every screen reads it (`rowMethodsOf`). */
export function fastNameRow(
  record: { id: string; attendeeId: string; name: string; payments: readonly PaymentRecord[] },
  methodOf: ReadonlyMap<string, RowMethod>,
): FastNameRow {
  const shown =
    record.payments.find((payment) => !payment.voided && !payment.refunded) ?? record.payments.find((payment) => !payment.voided);
  return {
    id: record.id,
    attendeeId: record.attendeeId,
    name: record.name,
    payment: shown
      ? {
          id: shown.id,
          amount: shown.amount,
          methodLabel: shown.methodLabelSnapshot,
          refunded: shown.refunded,
          discount: shown.discountSnapshot,
          method: methodOf.get(shown.id) ?? { corrections: [], change: null },
        }
      : null,
  };
}
