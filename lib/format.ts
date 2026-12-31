import { fromPiastres } from "./money.ts";

/**
 * Numeral convention (docs/02 §8, docs/04 §3): Arabic-Indic digits in `ar`,
 * Latin digits in `en`. Never mix within a locale — always format through here.
 */
const NUMBER_LOCALE: Record<string, string> = {
  ar: "ar-EG-u-nu-arab",
  en: "en-US",
};

/**
 * Day · short month · year in both locales (DES, docs/04 §3): "Oct 15, 2026" /
 * "١٥ أكتوبر ٢٠٢٦". `dateStyle: "medium"` gave Arabic a numeric date that reads
 * as either day-first or month-first.
 */
const DATE_PARTS: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };

export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[locale] ?? "en-US").format(value);
}

/**
 * A percentage as a whole number (Z3, D-Z03 item 7): 69.6 → "70%" in `en`,
 * "٧٠٪" in `ar` — the same signs as the `percent` messages. The one place a
 * quiz percentage is rounded and written.
 */
export function formatPercent(value: number, locale: string): string {
  return `${formatNumber(Math.round(value), locale)}${locale === "ar" ? "٪" : "%"}`;
}

/** A span of time, split for a label: 3_725_000 ms → 1 h 2 min 5 s (W4). */
export function elapsedParts(ms: number): { hours: number; minutes: number; seconds: number } {
  const total = Math.max(0, Math.round(ms / 1_000));
  return { hours: Math.floor(total / 3_600), minutes: Math.floor((total % 3_600) / 60), seconds: total % 60 };
}

/** A whole number padded to two digits — "05", "٠٥" — for minute lists. */
export function formatTwoDigits(value: number, locale: string): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    minimumIntegerDigits: 2,
    useGrouping: false,
  }).format(value);
}

export function formatDate(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    ...DATE_PARTS,
  }).format(value);
}

/**
 * A calendar day stored as a UTC-midnight marker (`Session.date`,
 * `ClassGroup.startDate`/`endDate`, a term's dates — R4). Formatted in UTC so
 * the stored day is the day shown, whatever timezone the server or the
 * browser runs in.
 */
export function formatDay(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    ...DATE_PARTS,
    timeZone: "UTC",
  }).format(value);
}

const RELATIVE_STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["minute", 60],
  ["hour", 60 * 60],
  ["day", 24 * 60 * 60],
];

/**
 * How long ago something happened, for the notification inbox (W1): "just
 * now", "5 minutes ago", "3 hours ago", "2 days ago" — and from a week on the
 * plain date, which no longer reads better as a count. Arabic-Indic digits in
 * Arabic, like every number here.
 */
export function formatRelativeTime(value: Date, now: Date, locale: string): string {
  const seconds = Math.max(0, Math.round((now.getTime() - value.getTime()) / 1000));
  if (seconds >= 7 * 24 * 60 * 60) return formatDate(value, locale);
  const format = new Intl.RelativeTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", { numeric: "auto" });
  if (seconds < 60) return format.format(0, "second");
  let unit: Intl.RelativeTimeFormatUnit = "minute";
  let size = 60;
  for (const [stepUnit, stepSize] of RELATIVE_STEPS) {
    if (seconds >= stepSize) {
      unit = stepUnit;
      size = stepSize;
    }
  }
  return format.format(-Math.floor(seconds / size), unit);
}

/** A class period or a term: "9 Oct 2026 – 1 Apr 2027", day markers in UTC. */
export function formatDayRange(start: Date, end: Date, locale: string): string {
  const format = new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    ...DATE_PARTS,
    timeZone: "UTC",
  });
  return normalizeSpaces(format.formatRange(start, end));
}

/**
 * A real instant — when a session was closed, when an attendance change was
 * made (R2) — rendered as date + 12-hour time **in the centre's timezone**,
 * so "closed at 6:05 PM" reads the same on any server or browser. Distinct
 * from `formatTime`, which renders a bare stored "HH:MM" wall-clock string.
 */
export function formatDateTime(value: Date, locale: string, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = {
    ...DATE_PARTS,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
  };
  try {
    return normalizeSpaces(
      new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", options).format(value),
    );
  } catch {
    // An unknown free-text `CenterSettings.timezone` falls back to Cairo,
    // the default every centre is created with.
    return normalizeSpaces(
      new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
        ...options,
        timeZone: "Africa/Cairo",
      }).format(value),
    );
  }
}

/**
 * A real instant as a 12-hour clock time alone ("4:05 PM") **in the centre's
 * timezone** — "already checked in at 4:05 PM" on the reception desk (R7).
 * The date-less sibling of `formatDateTime`.
 */
export function formatClockTime(value: Date, locale: string, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = { timeStyle: "short", hour12: true, timeZone };
  try {
    return normalizeSpaces(
      new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", options).format(value),
    );
  } catch {
    return normalizeSpaces(
      new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
        ...options,
        timeZone: "Africa/Cairo",
      }).format(value),
    );
  }
}

/**
 * A teacher's published rating (M17, docs/00-master-product-spec.md §5
 * "Teacher ratings") — always the average alone, out of 5, never a count
 * alongside it.
 */
export function formatRating(average: number, locale: string): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(average);
}

/**
 * Money display. Takes **piastres** (never EGP) so callers can't accidentally
 * format a raw float — conversion lives in lib/money.ts.
 */
export function formatMoney(
  piastres: number,
  locale: string,
  options?: {
    /**
     * Always two decimals — for a column, where `EGP 728` beside
     * `EGP 622.50` cannot line up (DES, docs/04 §3 "Figures").
     */
    fixed?: boolean;
  },
): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    style: "currency",
    currency: "EGP",
    minimumFractionDigits: options?.fixed || piastres % 100 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
    // The locale's own minus sign, on the right side of the figure in Arabic
    // — never a hand-glued hyphen (DES, docs/04 §14.4).
    signDisplay: "negative",
  }).format(fromPiastres(piastres));
}

/**
 * US dollars, for what WhatsApp charges KayEdu (FIX2) — a figure for KayEdu's
 * own console, never money of a center. Always two decimals.
 */
export function formatUsd(dollars: number, locale: string): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[locale] ?? "en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(dollars);
}

/**
 * Calendar chrome (docs/04-design-system.md §5 "Date control"). The month
 * heading, the weekday initials and the day numbers all render through here
 * for the same reason every other figure does: Arabic-Indic digits in `ar`,
 * Latin in `en`, and never a mix (docs/02 §8).
 */
export function formatMonthYear(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}

/**
 * Which weekday a calendar week opens on, per locale: Saturday in Arabic (as
 * in Egypt), Sunday in English. One rule for every month grid — the date
 * control's (`components/ui/calendar.tsx`) and the session calendar's (U7).
 */
/**
 * Y18: a month's name alone — "June" / "يونيو" — for the year-end month picker.
 * A fixed UTC day in a leap year, formatted in UTC, so no zone moves it.
 */
export function formatMonthName(month: number, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, month - 1, 1)),
  );
}

/** Y18: a day of the year with no year — "June 30" / "٣٠ يونيو" — an education system's year end. */
export function formatDayMonth(month: number, day: number, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", { month: "long", day: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, month - 1, day)),
  );
}

export function calendarWeekStart(locale: string): number {
  return locale === "ar" ? 6 : 0;
}

/** The single-letter column heading for a weekday, e.g. "M" / "ن". */
export function formatWeekdayNarrow(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    weekday: "narrow",
    timeZone: "UTC",
  }).format(value);
}

/** A weekday's full name; Sunday is 0, as the schedule stores it (4 January 2026 was a Sunday). */
export function formatWeekday(dayOfWeek: number, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    weekday: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2026, 0, 4 + dayOfWeek)));
}

/** A weekday's short name, for a tile or a narrow row: "Sun" / "الأحد" (BUG10). */
export function formatWeekdayShort(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", { weekday: "short", timeZone: "UTC" }).format(value);
}

/** A day of the week in view, with no year: "Jan 3" / "٣ يناير" (BUG10). */
export function formatShortDay(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", { day: "numeric", month: "short", timeZone: "UTC" }).format(value);
}

/** A near day as a person says it, with no year: "Sunday, January 3" / "الأحد، ٣ يناير" (BUG10). */
export function formatLongDay(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(value);
}

/** A whole hour on a time axis: "2 PM" / "٢ م"; 24 is midnight (BUG10). */
export function formatHour(hour: number, locale: string): string {
  return timeSpaces(
    new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", { hour: "numeric", hour12: true, timeZone: "UTC" }).format(
      new Date(Date.UTC(1970, 0, 1, hour % 24)),
    ),
  );
}

/** A bare day-of-month number for a calendar cell. */
export function formatDayOfMonth(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    day: "numeric",
    timeZone: "UTC",
  }).format(value);
}

/** The accessible name of a calendar cell — the full date, spelled out. */
export function formatFullDate(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", {
    dateStyle: "full",
    timeZone: "UTC",
  }).format(value);
}

/**
 * Wall-clock time display. Takes the `"HH:MM"` strings that `ClassSchedule`
 * and `Session` store (docs/01-data-model.md §2 — a plain wall-clock string,
 * never a timestamp) and renders them in the **12-hour** convention the
 * centres actually speak in: `4:00 PM` / `٤:٠٠ م`, never `16:00`.
 *
 * The string is parsed into a UTC instant and formatted in UTC so no server
 * or browser timezone can shift it — "16:00" is 4 PM in every locale.
 * Anything that isn't a valid `HH:MM` is passed through untouched rather than
 * rendered as "Invalid Date".
 */
function timeToUtcDate(value: string): Date | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return new Date(Date.UTC(1970, 0, 1, hours, minutes));
}

const timeFormatOptions: Intl.DateTimeFormatOptions = {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "UTC",
};

function normalizeSpaces(value: string): string {
  return value.replace(/[\u2009\u202F\u00A0]/g, " ");
}

/**
 * A time keeps its meridiem attached ("12:10 PM" never wraps to "12:10 / PM")
 * while a range may still break at its dash (DES, docs/04 §14.4). The same
 * characters on the server and in the browser, so hydration agrees.
 */
function timeSpaces(value: string): string {
  // Node and browsers put different spaces around the dash and before the
  // meridiem, and change them between versions, so each place gets its own here (GO4).
  return normalizeSpaces(value).replace(/ (?=\p{L})/gu, "\u00A0");
}

export function formatTime(value: string, locale: string): string {
  const date = timeToUtcDate(value);
  if (!date) return value;
  return timeSpaces(
    new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", timeFormatOptions).format(date),
  );
}

/**
 * A start–end pair as one range. `formatRange` collapses the shared meridiem
 * where the locale does ("4:00 – 5:30 PM") and picks the locale's own range
 * separator, which is why this never hand-joins with an en dash.
 */
export function formatTimeRange(start: string, end: string, locale: string): string {
  const from = timeToUtcDate(start);
  const to = timeToUtcDate(end);
  if (!from || !to) return `${formatTime(start, locale)}–${formatTime(end, locale)}`;
  return timeSpaces(
    new Intl.DateTimeFormat(NUMBER_LOCALE[locale] ?? "en-US", timeFormatOptions).formatRange(
      from,
      to,
    ),
  );
}

