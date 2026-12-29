import { formatDate, formatMoney } from "./format.ts";
import { formatPhone, normalizePhone } from "./phone.ts";
import { planAudience, planByKey, type PlanKey, type Plans } from "./plans.ts";
import { dayMarker } from "./scheduling.ts";

/**
 * **The contact form's message (BUG6, D-BUG6-5)** — pure rules, no page and no
 * server. KayEdu receives nothing from the form: the browser writes an email
 * and the person sends it from their own mailbox. So there is no action, no
 * request and no row; `check:public` holds that.
 */

export const CONTACT_PAYMENTS = ["cash", "bankTransfer", "instaPay", "wallet", "other"] as const;
export type ContactPayment = (typeof CONTACT_PAYMENTS)[number];

export const CONTACT_REACH = ["whatsapp", "call", "email"] as const;
export type ContactReach = (typeof CONTACT_REACH)[number];

export const CONTACT_LIMITS = { name: 80, centerName: 120, emailAddress: 254, note: 500 } as const;

export type ContactDetails = {
  /** The package, or null for a question about something else. */
  plan: PlanKey | null;
  name: string;
  phone: string;
  /** Asked for a center's package only. */
  centerName: string;
  payment: ContactPayment;
  /** "YYYY-MM-DD", or "" when they did not choose a day. */
  startDay: string;
  reach: ContactReach;
  email: string;
  note: string;
};

export type ContactError = "nameRequired" | "phoneRequired" | "phoneInvalid" | "centerRequired" | "emailRequired" | "emailInvalid";

/** What must be filled in before the message can be sent, by field. Empty = ready. */
export function contactErrors(details: ContactDetails): Partial<Record<"name" | "phone" | "centerName" | "email", ContactError>> {
  const errors: ReturnType<typeof contactErrors> = {};
  if (!details.name.trim()) errors.name = "nameRequired";
  if (!details.phone.trim()) errors.phone = "phoneRequired";
  else if (!normalizePhone(details.phone)) errors.phone = "phoneInvalid";
  if (isCenterPlan(details.plan) && !details.centerName.trim()) errors.centerName = "centerRequired";
  if (details.reach === "email" && !details.email.trim()) errors.email = "emailRequired";
  else if (details.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email.trim())) errors.email = "emailInvalid";
  return errors;
}

export function isCenterPlan(plan: PlanKey | null): boolean {
  return plan !== null && planAudience(plan) === "center";
}

/** One line of text, whatever was pasted into a one-line field. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** `Contact.message` of the message files, in the language of the page. */
export type ContactWords = (key: string, values?: Record<string, string | number>) => string;

/** The subject and the body, in the page's language. Only what was filled in is written. */
export function contactMessage(details: ContactDetails, plans: Plans, words: ContactWords, locale: string): { subject: string; body: string } {
  const name = oneLine(details.name);
  const plan = details.plan ? planByKey(plans, details.plan) : null;
  const packageName = plan
    ? words(`package.${plan.audience}`, { months: plan.months, price: formatMoney(plan.price, locale) })
    : null;
  const lines: (string | null)[] = [
    words("greeting"),
    packageName ? words("buy", { package: packageName }) : words("question"),
    "",
    line(words("name"), name),
    line(words("phone"), formatPhone(normalizePhone(details.phone) ?? details.phone.trim())),
    isCenterPlan(details.plan) ? line(words("center"), oneLine(details.centerName)) : null,
    plan ? line(words("payment"), words(`payments.${details.payment}`)) : null,
    plan && details.startDay ? line(words("start"), formatDate(dayMarker(details.startDay), locale)) : null,
    line(words("reach"), words(`reaches.${details.reach}`)),
    line(words("email"), details.email.trim()),
    details.note.trim() ? `\n${words("note")}:\n${details.note.trim()}` : null,
  ];
  return {
    subject: packageName ? words("subject", { package: packageName, name }) : words("subjectQuestion", { name }),
    body: lines.filter((text): text is string => text !== null).join("\n"),
  };
}

function line(label: string, value: string): string | null {
  return value ? `${label}: ${value}` : null;
}

/**
 * Windows opens nothing at all, without an error, for a `mailto:` link longer
 * than about 2,000 characters, and an Arabic letter takes six in a link. A
 * longer message is copied instead and the email opens with a short line that
 * says to paste it.
 */
export const MAILTO_MAX = 1_900;

/** RFC 6068: `%20`, never `+`, and CRLF between the lines. */
function mailto(address: string, subject: string, body: string): string {
  return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\r?\n/g, "\r\n"))}`;
}

/** The email app's link. `paste` = the message is too long for it, so the body only says to paste the copied one. */
export function emailAppLink(address: string, message: { subject: string; body: string }, pasteHere: string): { href: string; paste: boolean } {
  const full = mailto(address, message.subject, message.body);
  if (full.length <= MAILTO_MAX) return { href: full, paste: false };
  return { href: mailto(address, message.subject, pasteHere), paste: true };
}

/** Gmail's own "compose" page in the browser, for a computer with no email app. */
export function gmailLink(address: string, message: { subject: string; body: string }): string {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(address)}&su=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(message.body)}`;
}

/** What "Copy the message" copies: enough to send it from anywhere. */
export function copiedMessage(address: string, message: { subject: string; body: string }, words: ContactWords): string {
  return [`${words("to")}: ${address}`, `${words("subjectLabel")}: ${message.subject}`, "", message.body].join("\n");
}
