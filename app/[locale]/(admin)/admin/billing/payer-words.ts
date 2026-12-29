import { getTranslations } from "next-intl/server";

import { receiptText, reminderText, type BillingWords, type MethodWords, type ReceiptFacts, type ReminderFacts } from "@/lib/billing-messages";
import type { BillingContact } from "@/lib/db/billing";
import { whatsAppMessageUrl } from "@/lib/routes";

/** The payer's own language, whatever language the admin reads the page in (D-SUB-9). */
export type PayerWords = { words: BillingWords; method: MethodWords };

export async function loadPayerWords(locale: "ar" | "en"): Promise<PayerWords> {
  const [t, tMethod] = await Promise.all([
    getTranslations({ locale, namespace: "AdminBilling.messages" }),
    getTranslations({ locale, namespace: "AdminBilling.methods" }),
  ]);
  return { words: (key, values) => t(key, values), method: (method) => tMethod(method) };
}

export type AllPayerWords = Record<"ar" | "en", PayerWords>;

export async function loadAllPayerWords(): Promise<AllPayerWords> {
  const [ar, en] = await Promise.all([loadPayerWords("ar"), loadPayerWords("en")]);
  return { ar, en };
}

/** With no contact found, Arabic and no number: WhatsApp then asks whom to send it to. */
export const NO_CONTACT: BillingContact = { phone: null, locale: "ar" };

export function reminderHref(contact: BillingContact, facts: ReminderFacts, words: AllPayerWords): string {
  return whatsAppMessageUrl(contact.phone, reminderText(facts, words[contact.locale].words, contact.locale));
}

export function receiptHref(phone: string | null, facts: ReceiptFacts, words: PayerWords, locale: "ar" | "en"): string {
  return whatsAppMessageUrl(phone, receiptText(facts, words.words, words.method, locale));
}
