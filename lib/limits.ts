// Relative imports on purpose: the gates (check:security, check:admin …)
// exercise this module outside the Next.js runtime, where `@/` does not resolve.
import { cache } from "react";

import { prisma } from "./db/client.ts";
import { logBestEffort } from "./log.ts";
import { PREMIUM_WORKSPACES } from "./plans.ts";

/**
 * **The limits registry (Z11, D-Z11)** — every rate limit and count cap in
 * the product, named once. Code reads a limit only through this module:
 * `limitValue(key)` / `limitValues()` for the value in force, `LIMITS[key]`
 * for what it counts and its default.
 *
 * - **Default** = the constant the code used before Z11 (D-18, D-08, F2, F3,
 *   F6, W3a, W7a, W8b, W10, SEC-2a). A missing `PlatformLimit` row means the
 *   default.
 * - **Override** = a `PlatformLimit` row the platform admin wrote on
 *   `/admin/limits` (`lib/db/platform-limits.ts`), always within
 *   `[min, max]`. A stored value outside the range (the range changed in code
 *   later) is clamped into it on read, never trusted as-is.
 * - **What it counts** = per account, per client IP, per email, per phone,
 *   per branch or in total, in a fixed window (`windowMs`), or — a cap
 *   (`windowMs: null`) — how many one account, or one branch, may hold at once. The window is
 *   not editable; only the count. Since FIX2 a `windowMs: null` entry with a
 *   `unit` is a setting of the phone-code rules: a time, or a number of codes.
 * - **Security floor (D-Z11 item 5):** the limits that protect sign-in, sign-up
 *   and the confirmation email, password reset, phone codes, identity
 *   lookups, the current-password check and the one-time codes (family,
 *   assistant, workspace) are `floor: true`:
 *   their max is 3× the default, so no override can switch them off. Every
 *   other limit's max is 10× the default. Every min is 1 — a 0 would refuse
 *   everyone (the database CHECK holds `value >= 0` whatever writes the row).
 *
 * Overrides are read **once per request** (React `cache`, the
 * `lib/auth/session.ts` shape), never per check. Outside a request (the gates,
 * a script) `cache` does not memoize, so each read is fresh. If the store
 * cannot be read the defaults apply (logged) — the limiter itself still fails
 * closed.
 *
 * Labels are messages (`AdminLimits.items.<key>` in messages/en.json and
 * ar.json — CLAUDE.md rule 5), keyed by the registry key; `check:admin`
 * asserts every key has both.
 */

export type LimitGroup = "signIn" | "phoneCodes" | "identity" | "account" | "codes" | "selfService" | "teachHere" | "workspaces" | "assessments" | "catalog";
/** What one count is attached to. */
export type LimitSubject = "account" | "ip" | "email" | "phone" | "branch" | "student" | "link" | "browser" | "total";

export type LimitDefinition = {
  group: LimitGroup;
  per: LimitSubject;
  /** The fixed window, in ms; `null` = a cap on what one account (or one branch, `per`) holds at once. */
  windowMs: number | null;
  default: number;
  min: number;
  max: number;
  /** D-Z11 item 5: a protective limit whose max cannot switch it off. */
  floor: boolean;
  /** FIX2 (D-FIX2): the value is a time or a number of codes — a rule's setting, not a count of what is held. */
  unit?: "minutes" | "hours" | "codes";
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type RateDefinition = LimitDefinition & { windowMs: number };
type CapDefinition = LimitDefinition & { windowMs: null };

/** A protective rate limit: 1 … 3× the default (D-Z11 item 5). */
function guard(group: LimitGroup, per: LimitSubject, windowMs: number, value: number): RateDefinition {
  return { group, per, windowMs, default: value, min: 1, max: value * 3, floor: true };
}

/** Any other rate limit: 1 … 10× the default. */
function rate(group: LimitGroup, per: LimitSubject, windowMs: number, value: number): RateDefinition {
  return { group, per, windowMs, default: value, min: 1, max: value * 10, floor: false };
}

/** A cap on what one account (or one branch) holds at once: 1 … 10× the default. */
function cap(group: LimitGroup, value: number, per: "account" | "branch" = "account"): CapDefinition {
  return { group, per, windowMs: null, default: value, min: 1, max: value * 10, floor: false };
}

/** FIX2: a number inside one of the phone-code rules — 1 … 3× the default, like every protective limit. */
function setting(per: LimitSubject, unit: NonNullable<LimitDefinition["unit"]>, value: number): CapDefinition {
  return { group: "phoneCodes", per, windowMs: null, default: value, min: 1, max: value * 3, floor: true, unit };
}

/** GO2 (D-GO2): a phone code's digits, minutes and tries (a file the browser may read). */
export { PHONE_CODE } from "./phone-code/rules.ts";

/**
 * GO2 (D-GO2): a WhatsApp code alone resets a password only while the account
 * was used within this many days. After that the number may be someone else's
 * by now, so the link sent to the account's email is needed too.
 */
export const PASSWORD_RESET_PHONE_ONLY_DAYS = 60;

/** GO2: how long a password-reset link's visit may choose a new password. */
export const PASSWORD_RESET_VISIT_MINUTES = 60;

/**
 * GO3 (D-GO3-4): "That's me" / "Not me". `undoDays` — how long a "Not me" can
 * be taken back. `repeats` — how many more times the same number on the same
 * record asks the same account, within `repeatDays`, after its branch wrote the
 * number again. Then nothing is shown, and nobody is told why.
 */
export const PHONE_QUESTION = { undoDays: 7, repeats: 2, repeatDays: 30 } as const;

/**
 * ADD3 (D-ADD3-1): when a student is on a branch's **Follow up** page.
 * `absencesInARow` — absent this many times in a row in one class. `awayDays` —
 * did not come to anything at the branch for this many days, although their
 * class had sessions. `notDoneInARow` — notebook homework ticked "Not done" this
 * many times in a row in one class. Fixed here, not on /admin/limits: they
 * decide whom staff call, and protect nothing.
 */
export const FOLLOW_UP = { absencesInARow: 2, awayDays: 21, notDoneInARow: 2 } as const;

/**
 * ADD5 (D-ADD5-6): how long a check-in waits to hear whether something required
 * was not done. Past it the student is let in without the question.
 */
export const ENTRY_QUESTION_MS = 1_500;

export const LIMITS = {
  // Sign-in, sign-up and the confirmation email — per email and per client IP (SEC-2a).
  signInPerEmail: guard("signIn", "email", 10 * MINUTE, 10),
  signInPerIp: guard("signIn", "ip", 10 * MINUTE, 50),
  signUpPerEmail: guard("signIn", "email", HOUR, 5),
  signUpPerIp: guard("signIn", "ip", HOUR, 10),
  resendPerEmail: guard("signIn", "email", 10 * MINUTE, 3),
  resendPerIp: guard("signIn", "ip", 10 * MINUTE, 10),
  // GO2 (D-GO2): sign-in with a phone counts on the phone, never on the email it
  // belongs to — sharing one count would say which phone goes with which email.
  signInPerPhone: guard("signIn", "phone", 10 * MINUTE, 10),
  // GO2: "Forgot password?" — asking, whether the account exists or not.
  resetPerEmail: guard("signIn", "email", HOUR, 3),
  resetPerPhone: guard("signIn", "phone", HOUR, 3),
  resetPerIp: guard("signIn", "ip", HOUR, 10),
  // FIX2 (D-FIX2-2 … -5; re-decides D-GO2-2): every phone code asked for, so
  // nobody can waste KayEdu's messages, or use the day up so that real people
  // get none. Read together, in one step, by lib/db/phone-code-gate.ts. A
  // network's numbers are high on purpose: a whole center shares one Wi-Fi.
  phoneCodePerPhoneDay: guard("phoneCodes", "phone", DAY, 5),
  phoneCodePerUserDay: guard("phoneCodes", "account", DAY, 8),
  phoneCodePerBrowserDay: guard("phoneCodes", "browser", DAY, 10),
  phoneCodePerIp: guard("phoneCodes", "ip", HOUR, 60),
  phoneCodePerIpDay: guard("phoneCodes", "ip", DAY, 200),
  // How long one phone waits after its 1st, 2nd, 3rd and 4th code of the day.
  phoneCodeWait1: setting("phone", "minutes", 1),
  phoneCodeWait2: setting("phone", "minutes", 5),
  phoneCodeWait3: setting("phone", "minutes", 30),
  phoneCodeWait4: setting("phone", "minutes", 120),
  // A number that never answers: this many codes in a row stop it, for so long.
  phoneCodeUnanswered: setting("phone", "codes", 3),
  phoneCodeStopHours: setting("phone", "hours", 24),
  // The whole platform's day (up to 10,000), and how many of it only resets may use.
  phoneCodeTotalPerDay: rate("phoneCodes", "total", DAY, 1000),
  phoneCodeResetReserve: setting("total", "codes", 100),
  // GO2: typing a code. Each code also dies after PHONE_CODE.tries.
  phoneCodeTryPerIp: guard("phoneCodes", "ip", 10 * MINUTE, 30),
  // D-08: every path that can reveal who owns a contact — per staff member and per branch.
  identityLookupPerUser: guard("identity", "account", MINUTE, 20),
  identityLookupPerCenter: guard("identity", "branch", MINUTE, 60),
  // AA9 (T3, D-AA9-12): the Excel import — one count per preview and per import
  // of a whole file (up to 1,000 rows), whose row lookups then spend no
  // per-minute lookup limit. Protective, like the lookups it stands in for.
  peopleImportPerUser: guard("identity", "account", HOUR, 10),
  peopleImportPerCenter: guard("identity", "branch", HOUR, 20),
  // GO3 (D-GO3-5): how often a branch may change the phone on one student's
  // record, since each change asks a different person "is this you?". Counted by
  // lib/db/student-phone.ts from the changes themselves, over the last hour (the
  // limiter's buckets are fixed windows and cannot say when to try again).
  studentPhoneChangePerStudent: guard("identity", "student", HOUR, 3),
  // GO3: answering "That's me" / "Not me", undoing, sending a new number.
  phoneAnswerPerUser: guard("identity", "account", HOUR, 40),
  // FIX2 (D-FIX2-8): the same for one network, so many accounts are no way around it.
  phoneAnswerPerIp: guard("identity", "ip", HOUR, 400),
  // BUG5 (D-BUG5-2): how often one teacher may look a student of the branch up
  // by exact code or phone. Codes are short, so trying them one by one is slow.
  teacherStudentLookupPerUser: guard("identity", "account", HOUR, 60),
  // F2: Account settings changes that check the current password.
  accountVerifyPerUser: guard("account", "account", 15 * MINUTE, 5),
  accountVerifyPerIp: guard("account", "ip", 15 * MINUTE, 30),
  // GO4 (OD-4): an Owner's copy of a branch's data — counted once the password is right.
  dataExportPerUser: guard("account", "account", HOUR, 3),
  dataExportPerCenter: guard("account", "branch", DAY, 6),
  // UI2 (D-UI2-5): the error screen's one log line, callable by anyone — generous,
  // since a whole centre's Wi-Fi is one address.
  errorReportPerIp: guard("account", "ip", HOUR, 120),
  // One-time codes: a parent code (F3), an assistant code (W7a), a workspace share code (W10).
  familyJoinPerUser: guard("codes", "account", HOUR, 10),
  familyJoinPerIp: guard("codes", "ip", HOUR, 10),
  assistantJoinPerUser: guard("codes", "account", HOUR, 10),
  assistantJoinPerIp: guard("codes", "ip", HOUR, 10),
  workspaceJoinPerUser: guard("codes", "account", HOUR, 10),
  workspaceJoinPerIp: guard("codes", "ip", HOUR, 60),
  // AA10 (T33, D-AA10): opening and using a workspace registration link — per
  // account (every open and every Register counts, right or wrong), and per
  // link (how many registrations one link takes in an hour).
  workspaceJoinLinkPerUser: guard("codes", "account", HOUR, 20),
  workspaceJoinLinkPerLink: guard("codes", "link", HOUR, 60),
  // D-18 (SEC-2c): the student portal's reserve / enrol / book. The IP limits
  // are generous on purpose: a whole centre's Wi-Fi is one IP.
  openReservations: cap("selfService", 30),
  activeEnrollments: cap("selfService", 30),
  openBookings: cap("selfService", 10),
  selfServicePerUser: rate("selfService", "account", HOUR, 30),
  selfServicePerIp: rate("selfService", "ip", HOUR, 300),
  // D-18 / Y9: "Request to teach here" (a new class or a session at a branch).
  teachRequestPerUser: rate("teachHere", "account", DAY, 10),
  teachRequestPerIp: rate("teachHere", "ip", DAY, 30),
  // AA14 (U3): which rooms are free, asked as a teacher fills in a request.
  roomAvailabilityPerUser: rate("teachHere", "account", HOUR, 120),
  // BUG5: students a teacher adds to, registers for or takes off their own classes and sessions.
  teacherStudentChangePerUser: rate("teachHere", "account", HOUR, 120),
  // ADD6: many private students at once — Excel files read for a preview, and
  // adds of up to 500 in one act (from the teacher's lists or from a file).
  privateStudentsFilePerUser: rate("teachHere", "account", HOUR, 20),
  privateStudentsBringPerUser: rate("teachHere", "account", HOUR, 10),
  // ADD7: Excel files of their own private students a teacher downloads.
  ownContactsExportPerUser: rate("teachHere", "account", HOUR, 10),
  // W8b, W10, W5: a premium teacher's workspaces.
  workspaceStudentAddPerUser: rate("workspaces", "account", HOUR, 60),
  workspaceInvitePerUser: rate("workspaces", "account", DAY, 20),
  workspaceShareCodePerUser: rate("workspaces", "account", DAY, 30),
  // BUG6 (D-BUG6-4): 25 with premium, 100 while the premium is a yearly plan.
  workspaceActive: cap("workspaces", PREMIUM_WORKSPACES.standard),
  workspaceActiveYearly: cap("workspaces", PREMIUM_WORKSPACES.yearly),
  // W3a: autosave and start, per account only (a class shares one Wi-Fi address).
  assessmentWritePerUser: rate("assessments", "account", MINUTE, 120),
  // BUG4 (D-BUG4-3): requests to KayEdu for a missing catalog entry that one branch has open at once.
  openCatalogRequests: cap("catalog", 10, "branch"),
} as const satisfies Record<string, LimitDefinition>;

export type LimitKey = keyof typeof LIMITS;
export type LimitValues = Record<LimitKey, number>;

/** The windowed limits — the only names the limiter accepts. */
export type RateLimitKey = { [K in LimitKey]: (typeof LIMITS)[K] extends RateDefinition ? K : never }[LimitKey];

export const LIMIT_KEYS = Object.keys(LIMITS) as LimitKey[];

/** The order the console groups them in. */
export const LIMIT_GROUPS: readonly LimitGroup[] = ["signIn", "phoneCodes", "identity", "account", "codes", "selfService", "teachHere", "workspaces", "assessments", "catalog"];

export function isLimitKey(key: string): key is LimitKey {
  return Object.prototype.hasOwnProperty.call(LIMITS, key);
}

/** Every default — what a fresh install enforces. */
export function limitDefaults(): LimitValues {
  return Object.fromEntries(LIMIT_KEYS.map((key) => [key, LIMITS[key].default])) as LimitValues;
}

/** True when `value` is a whole number inside the limit's range. */
export function isWithinRange(key: LimitKey, value: number): boolean {
  const { min, max } = LIMITS[key];
  return Number.isInteger(value) && value >= min && value <= max;
}

/** A stored value forced into the current range (a range may tighten after a row was written). */
export function clampLimit(key: LimitKey, value: number): number {
  const { min, max } = LIMITS[key];
  if (!Number.isFinite(value)) return LIMITS[key].default;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** Defaults overlaid with stored rows (unknown keys ignored, values clamped). */
export function resolveLimits(rows: readonly { key: string; value: number }[]): LimitValues {
  const values = limitDefaults();
  for (const row of rows) if (isLimitKey(row.key)) values[row.key] = clampLimit(row.key, row.value);
  return values;
}

/** The values in force — one read of `PlatformLimit` per request. */
export const limitValues = cache(async (): Promise<LimitValues> => {
  try {
    const rows = await prisma.platformLimit.findMany({ select: { key: true, value: true } });
    return resolveLimits(rows);
  } catch (error) {
    logBestEffort("limits read")(error);
    return limitDefaults();
  }
});

/** One limit's value in force. */
export async function limitValue(key: LimitKey): Promise<number> {
  return (await limitValues())[key];
}
