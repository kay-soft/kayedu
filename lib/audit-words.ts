import type { AuditName, AuditRef, AuditWords } from "./audit-sentence.ts";
import { formatDateTime, formatDay, formatMoney, formatNumber, formatPercent, formatTime, formatWeekday } from "./format.ts";
import { dayMarker, isValidTime, todayInTimezone } from "./scheduling.ts";
import { WORKSPACE_COLORS } from "./workspace-colors.ts";

/**
 * The reader's half of an audit sentence (BUG4, note 24): `lib/audit-sentence.ts`
 * says which words a row needs, this finds them — in `AuditSentences.words`
 * first, then in the text the app already shows for the same thing (a role, a
 * permission, a limit), so the trail never calls it by a second name.
 *
 * `t` is a translator of the whole catalogue. Free of Next and Prisma: the
 * gates build the same words from the message files.
 */
export type AuditTranslator = { (key: string): string; has: (key: string) => boolean };

/** Where the app already names a stored key. */
const ELSEWHERE: readonly ((key: string) => string | null)[] = [
  (key) => `Roles.${key}`,
  (key) => `Audit.status.${key}`,
  (key) => `AdminBilling.cycles.${key}`,
  (key) => `AdminBilling.methods.${key}`,
  (key) => `Assistants.presets.${key}.label`,
  (key) => `Students.consent.method.${key}`,
  (key) => `Settings.permissions.${key}`,
  (key) => under(key, "permission_", (rest) => `Settings.permissions.actions.${rest}`),
  (key) => under(key, "assistant_", (rest) => `Assistants.permissions.${rest.replaceAll("_", ".")}.label`),
  (key) => under(key, "audience_", (rest) => `AdminAnnouncements.audiences.${rest}`),
  (key) => under(key, "request_", (rest) => `RequestOffers.fields.${rest}`),
  (key) => under(key, "limit_", (rest) => `AdminLimits.items.${rest}`),
  (key) => under(key, "money_", (rest) => (MONEY_KIND[rest] ? `MethodCorrection.kind.${MONEY_KIND[rest]}` : null)),
  (key) => under(key, "color_", (hex) => `Workspaces.colors.${WORKSPACE_COLORS.find((color) => color.hex === hex)?.key ?? "none"}`),
  (key) => under(key, "booking_", (rest) => `Sessions.newSession.revision.modes.${rest}`),
];

const MONEY_KIND: Readonly<Record<string, string>> = {
  Payment: "payment",
  WorkbookSale: "workbookSale",
  Settlement: "settlement",
  Refund: "refund",
  Expense: "expense",
  WorkbookTeacherPayment: "workbookTeacherPayment",
};

function under(key: string, prefix: string, path: (rest: string) => string | null): string | null {
  return key.startsWith(prefix) ? path(key.slice(prefix.length)) : null;
}

/** A stored key in words; the key itself when nothing names it (and `check:audit-retention` fails). */
export function auditWord(t: AuditTranslator, key: string): string {
  const own = `AuditSentences.words.${key}`;
  if (t.has(own)) return t(own);
  for (const find of ELSEWHERE) {
    const path = find(key);
    if (path && t.has(path)) return t(path);
  }
  return key;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function auditWords(input: {
  t: AuditTranslator;
  locale: string;
  timeZone: string;
  names: (ref: AuditRef) => AuditName | undefined;
  /** `center.profit.view` at a branch; always on KayEdu's pages. */
  shares: boolean;
  limitsHref: string | null;
}): AuditWords {
  const { t, locale, timeZone } = input;
  const word = (key: string) => auditWord(t, key);
  const label = (group: "fields" | "inText", key: string) => {
    const path = `AuditSentences.${group}.${key}`;
    return t.has(path) ? t(path) : t.has(`AuditSentences.fields.${key}`) ? t(`AuditSentences.fields.${key}`) : key;
  };
  return {
    name: (ref) => {
      if (ref.kind === "limit") return { label: word(`limit_${ref.id}`), href: input.limitsHref };
      return input.names(ref) ?? { label: t(`AuditSentences.gone.${ref.kind}`), href: null };
    },
    word,
    field: (key) => label("fields", key),
    inText: (key) => label("inText", key),
    money: (piastres) => formatMoney(piastres, locale),
    number: (value) => formatNumber(value, locale),
    percent: (value) => formatPercent(value, locale),
    day: (value) => {
      if (ISO_DAY.test(value)) return formatDay(dayMarker(value), locale);
      const instant = new Date(value);
      return Number.isNaN(instant.getTime()) ? value : formatDay(todayInTimezone(timeZone, instant), locale);
    },
    moment: (iso) => {
      const date = new Date(iso);
      return Number.isNaN(date.getTime()) ? iso : formatDateTime(date, locale, timeZone);
    },
    time: (value) => (isValidTime(value) ? formatTime(value, locale) : value),
    weekday: (dayOfWeek) => formatWeekday(dayOfWeek, locale),
    list: (items) => items.join(locale === "ar" ? "، " : ", "),
    shares: input.shares,
  };
}

/** A value inside a sentence keeps its own direction, so a Latin name does not reorder an Arabic line. */
export const isolate = (value: string): string => `\u2068${value}\u2069`;
