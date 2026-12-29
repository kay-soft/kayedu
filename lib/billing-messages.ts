import { receiptNumber, type PlatformPaymentMethodValue } from "./billing.ts";
import { formatDay, formatMoney } from "./format.ts";
import { dayMarker } from "./scheduling.ts";

/**
 * **What KayEdu writes to a payer on WhatsApp (D-SUB-9)** — pure: the receipt as
 * text and the reminder. The words are `AdminBilling.messages` in the payer's
 * own language; the platform admin reads the message in WhatsApp, may change
 * it, and sends it. Nothing is sent from here.
 */
export type BillingWords = (key: string, values?: Record<string, string | number>) => string;
export type MethodWords = (method: PlatformPaymentMethodValue) => string;

const dayText = (day: string, locale: string) => formatDay(dayMarker(day), locale);

export type ReceiptFacts = {
  receiptNo: number;
  payer: string;
  kind: "center" | "teacher";
  amount: number;
  method: PlatformPaymentMethodValue;
  periodFrom: string;
  periodTo: string;
  paidAt: string;
};

/** The receipt's lines, the same on paper, in the picture and in the message. Never the reference, a proof or a note. */
export function receiptLines(facts: ReceiptFacts, words: BillingWords, method: MethodWords, locale: string): { label: string; value: string }[] {
  return [
    { label: words("receivedFrom"), value: facts.payer },
    { label: words("for"), value: words(facts.kind === "center" ? "subscription" : "premium") },
    { label: words("period"), value: words("periodValue", { from: dayText(facts.periodFrom, locale), to: dayText(facts.periodTo, locale) }) },
    { label: words("paidWith"), value: method(facts.method) },
    { label: words("paidOn"), value: dayText(facts.paidAt, locale) },
  ];
}

export function receiptText(facts: ReceiptFacts, words: BillingWords, method: MethodWords, locale: string): string {
  return [
    words("receiptTitle", { number: receiptNumber(facts.receiptNo) }),
    ...receiptLines(facts, words, method, locale).map((line) => `${line.label}: ${line.value}`),
    `${words("amount")}: ${formatMoney(facts.amount, locale)}`,
    words("thanks"),
  ].join("\n");
}

/** `day` is the due day for a center, the last premium day for a teacher, and a trial's last free day. */
export type ReminderFacts = { payer: string; amount: number; day: string } & (
  | { kind: "center"; trial: boolean; past: boolean }
  | { kind: "teacher"; past: boolean }
);

export function reminderText(facts: ReminderFacts, words: BillingWords, locale: string): string {
  const key = facts.kind === "center" ? (facts.trial ? "remindTrial" : facts.past ? "remindCenterPast" : "remindCenter") : facts.past ? "remindTeacherPast" : "remindTeacher";
  return words(key, { payer: facts.payer, amount: formatMoney(facts.amount, locale), day: dayText(facts.day, locale) });
}
