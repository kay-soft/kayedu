import type { PhoneCodePurpose, Prisma, PrismaClient } from "@prisma/client";

// Relative imports only: `npm run check:phone-verification` runs this module
// outside the Next.js runtime.
import { LIMITS, limitValues, type LimitValues, type RateLimitKey } from "../limits.ts";
import { logBestEffort } from "../log.ts";
import { reportServerError } from "../monitoring/server.ts";
import { PHONE_CODE_LEVELS, dedupeKeys, type PhoneCodeLevel } from "../notifications/kinds.ts";
import { dateKey } from "../scheduling.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { notify } from "./notify.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";

/**
 * **The one gate before every phone code (FIX2, D-FIX2)** — sign-up, Account,
 * "Forgot password?" and whatever comes later ask `askForCode` before a message
 * goes out, and `sendPhoneCode` (lib/db/phone-codes.ts), the only caller of a
 * sender, sends nothing without its answer.
 *
 * - **It counts in the database**, so a refresh, a new tab or another device
 *   changes nothing, and one request at a time (an advisory lock): two at the
 *   same moment are two. Only a request that passed is counted; a refused one
 *   never makes anybody wait longer. If anything cannot be read or written,
 *   the answer is `unavailable` and nothing is sent.
 * - **What it asks** (numbers: `lib/limits.ts`, changed on /admin/limits): the
 *   stop-all switch; whether this number is stopped or still waiting; the
 *   day's count of the number, the account and the browser; the hour's and the
 *   day's of the network; the platform's day, whose last codes are for resets.
 * - **A reset says nothing about accounts.** `requestPasswordReset` does not know
 *   yet whether the number is anyone's, so it asks with `userId: null`. That
 *   counts everything a stranger could see, the same with and without an
 *   account, and gives a `CodeTurn`. Only when an account is found, after the
 *   answer, does `takeTurn` count the account and the platform's day — and a
 *   refusal there is silent.
 * - **A number that never answers** is stopped after `phoneCodeUnanswered`
 *   codes in a row. A right code starts its count again (`codeAnswered`). A
 *   message that could not be sent does not count (`codeNotDelivered`) — except
 *   for a reset, where taking it back would show that the number has an account.
 *
 * The rows hold a number (`PhoneCodeState`, and the limiter's buckets) or a
 * plain count, never an account beside a number. Nothing here is logged.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** A number's row goes this long after its last request — more than any wait or stop. */
const STATE_DAYS = 7;

/** Why a request was refused — the closed list the tracker counts by (a CHECK holds the same). */
export const CODE_REFUSALS = ["paused", "stopped", "wait", "phone", "account", "browser", "network", "total"] as const;
export type CodeRefusal = (typeof CODE_REFUSALS)[number];

export type CodeRequest = {
  phone: string;
  /** Null = a reset, before anybody looked for the account. */
  userId: string | null;
  purpose: PhoneCodePurpose;
  /** The client address; null = a caller that has none (a gate). */
  ip: string | null;
  /** The signed browser id (lib/auth/browser-id.ts); null = a caller that has none. */
  browser?: string | null;
};

/** `until` — when it can be asked again; null = nobody knows (stopped by KayEdu). */
export type CodeRefused = { ok: false; error: "refused"; reason: CodeRefusal; until: Date | null } | { ok: false; error: "unavailable" };

/** A reset's place in the queue, good for one message to one number. */
export type CodeTurn = { readonly phone: string };
const turns = new WeakSet<CodeTurn>();

/** `nextAt` — when the same person may ask for the next one. */
export type CodeAnswer = { ok: true; nextAt: Date; turn: CodeTurn | null } | CodeRefused;

type Count = { name: RateLimitKey; key: string; reason: CodeRefusal };

const dayOf = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const nextDay = (now: Date): Date => new Date(dayOf(now).getTime() + DAY_MS);
const windowStart = (name: RateLimitKey, now: Date): Date => new Date(now.getTime() - (now.getTime() % LIMITS[name].windowMs));
const bucket = ({ name, key }: Pick<Count, "name" | "key">): string => `${name}:${key}`;

/** What one request is counted on. The reset's own two are the ones "Forgot password?" had since GO2. */
function countsOf(input: CodeRequest): Count[] {
  const { phone, userId, ip, browser } = input;
  return [
    { name: "phoneCodePerPhoneDay", key: phone, reason: "phone" },
    ...(input.purpose === "RESET" ? [{ name: "resetPerPhone" as const, key: phone, reason: "phone" as const }] : []),
    ...(userId ? [{ name: "phoneCodePerUserDay" as const, key: userId, reason: "account" as const }] : []),
    ...(browser ? [{ name: "phoneCodePerBrowserDay" as const, key: browser, reason: "browser" as const }] : []),
    ...(ip
      ? [
          { name: "phoneCodePerIp" as const, key: ip, reason: "network" as const },
          { name: "phoneCodePerIpDay" as const, key: ip, reason: "network" as const },
          ...(input.purpose === "RESET" ? [{ name: "resetPerIp" as const, key: ip, reason: "network" as const }] : []),
        ]
      : []),
  ];
}

/** How many codes of the day this purpose may use: the last ones are kept for resets. */
function roomFor(purpose: PhoneCodePurpose, limits: LimitValues): number {
  return purpose === "RESET" ? limits.phoneCodeTotalPerDay : Math.max(0, limits.phoneCodeTotalPerDay - limits.phoneCodeResetReserve);
}

type Standing = {
  refusals: { reason: CodeRefusal; until: Date | null }[];
  /** This number's codes today, before this one. */
  today: number;
  unanswered: number;
};

/** Reads where a request stands. Counts nothing. */
async function standing(db: Db, input: CodeRequest, limits: LimitValues, now: Date): Promise<Standing> {
  const counts = countsOf(input);
  const buckets = await db.rateLimitBucket.findMany({ where: { key: { in: counts.map(bucket) } } });
  const state = await db.phoneCodeState.findUnique({ where: { phone: input.phone } });
  const day = await db.phoneCodeDay.findUnique({ where: { day: dayOf(now) } });
  const paused = await db.phoneCodePause.findUnique({ where: { id: 1 } });

  const used = (count: Count): number => {
    const row = buckets.find((found) => found.key === bucket(count));
    return row && row.windowStart.getTime() === windowStart(count.name, now).getTime() ? row.count : 0;
  };
  const refusals: Standing["refusals"] = [];
  if (paused) refusals.push({ reason: "paused", until: null });
  if (state?.stoppedUntil && state.stoppedUntil > now) refusals.push({ reason: "stopped", until: state.stoppedUntil });
  if (state && state.nextAt > now) refusals.push({ reason: "wait", until: state.nextAt });
  for (const count of counts) {
    if (used(count) >= limits[count.name]) {
      refusals.push({ reason: count.reason, until: new Date(windowStart(count.name, now).getTime() + LIMITS[count.name].windowMs) });
    }
  }
  if (day && day.confirm + day.reset >= roomFor(input.purpose, limits)) refusals.push({ reason: "total", until: nextDay(now) });
  else if (!day && roomFor(input.purpose, limits) === 0) refusals.push({ reason: "total", until: nextDay(now) });

  const stopOver = Boolean(state?.stoppedUntil && state.stoppedUntil <= now);
  return { refusals, today: used(counts[0]), unanswered: state && !stopOver ? state.unanswered : 0 };
}

/** The one refusal a person is told: the switch, else the one that lasts longest. */
function told(refusals: Standing["refusals"]): { reason: CodeRefusal; until: Date | null } | null {
  if (refusals.length === 0) return null;
  return refusals.reduce((worst, one) => (worst.until === null ? worst : one.until === null || one.until > worst.until ? one : worst));
}

/** One request at a time, everywhere: what was read is still true when it is written. */
async function lockCodes(tx: Tx): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('phone-codes', 0))`;
}

async function addOne(tx: Tx, count: Count, now: Date): Promise<number> {
  const start = windowStart(count.name, now);
  const rows = await tx.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "windowStart", "count") VALUES (${bucket(count)}, ${start}, 1)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."windowStart" = EXCLUDED."windowStart" THEN "RateLimitBucket"."count" + 1 ELSE 1 END,
      "windowStart" = EXCLUDED."windowStart"
    RETURNING "count"`;
  return rows[0].count;
}

async function addToDay(tx: Tx, purpose: PhoneCodePurpose, now: Date): Promise<void> {
  const one = purpose === "RESET" ? { reset: 1 } : { confirm: 1 };
  await tx.phoneCodeDay.upsert({
    where: { day: dayOf(now) },
    create: { day: dayOf(now), ...one },
    update: purpose === "RESET" ? { reset: { increment: 1 } } : { confirm: { increment: 1 } },
  });
}

async function countRefusal(db: Db, reason: CodeRefusal, now: Date): Promise<void> {
  const day = dayOf(now);
  await db.$executeRaw`
    INSERT INTO "PhoneCodeRefusal" ("day", "reason", "count") VALUES (${day}::date, ${reason}, 1)
    ON CONFLICT ("day", "reason") DO UPDATE SET "count" = "PhoneCodeRefusal"."count" + 1`;
}

async function refuse(db: PrismaClient, refusal: { reason: CodeRefusal; until: Date | null }, now: Date): Promise<CodeRefused> {
  await countRefusal(db, refusal.reason, now).catch(logBestEffort("phone code refusal count"));
  return { ok: false, error: "refused", ...refusal };
}

/** Asks for one code. `ok` means it is counted, and one message may go to this number now. */
export async function askForCode(db: PrismaClient, input: CodeRequest, now: Date = new Date()): Promise<CodeAnswer> {
  try {
    const limits = await limitValues();
    // First without the lock: a request that is refused anyway holds nobody up.
    const early = told((await standing(db, input, limits, now)).refusals);
    if (early) return await refuse(db, early, now);

    const answer = await db.$transaction(async (tx) => {
      await lockCodes(tx);
      const stands = await standing(tx, input, limits, now);
      const refusal = told(stands.refusals);
      if (refusal) return { refusal, nextAt: now };
      for (const count of countsOf(input)) await addOne(tx, count, now);
      const waits = [limits.phoneCodeWait1, limits.phoneCodeWait2, limits.phoneCodeWait3, limits.phoneCodeWait4];
      const nextAt = new Date(now.getTime() + waits[Math.min(stands.today, waits.length - 1)] * MINUTE_MS);
      const unanswered = stands.unanswered + 1;
      const stoppedUntil = unanswered >= limits.phoneCodeUnanswered ? new Date(now.getTime() + limits.phoneCodeStopHours * HOUR_MS) : null;
      const row = { nextAt, unanswered, stoppedUntil, lastAt: now };
      await tx.phoneCodeState.upsert({ where: { phone: input.phone }, create: { phone: input.phone, ...row }, update: row });
      // The account is known, so the message is as good as sent. A reset's is counted by `takeTurn`.
      if (input.userId) await addToDay(tx, input.purpose, now);
      return { refusal: null, nextAt: told((await standing(tx, input, limits, now)).refusals)?.until ?? nextAt };
    }, WRITE_TRANSACTION_OPTIONS);
    if (answer.refusal) return await refuse(db, answer.refusal, now);

    await db.phoneCodeState
      .deleteMany({ where: { lastAt: { lt: new Date(now.getTime() - STATE_DAYS * DAY_MS) } } })
      .catch(logBestEffort("phone code state prune"));
    if (input.userId) {
      await tellMarks(db, limits, now);
      return { ok: true, nextAt: answer.nextAt, turn: null };
    }
    const turn: CodeTurn = { phone: input.phone };
    turns.add(turn);
    return { ok: true, nextAt: answer.nextAt, turn };
  } catch (error) {
    // The count could not be read or written: nothing is sent.
    logBestEffort("phone code gate")(error);
    return { ok: false, error: "unavailable" };
  }
}

/**
 * The half of a reset nobody is told about: an account was found, so its own
 * day and the platform's are counted now. The switch is asked again, because it
 * may have been pressed since.
 */
export async function takeTurn(db: PrismaClient, turn: CodeTurn, input: { phone: string; userId: string }, now: Date = new Date()): Promise<boolean> {
  if (turn.phone !== input.phone || !turns.delete(turn)) return false;
  try {
    const limits = await limitValues();
    const account: Count = { name: "phoneCodePerUserDay", key: input.userId, reason: "account" };
    const reason = await db.$transaction(async (tx): Promise<CodeRefusal | null> => {
      await lockCodes(tx);
      if (await tx.phoneCodePause.findUnique({ where: { id: 1 } })) return "paused";
      const day = await tx.phoneCodeDay.findUnique({ where: { day: dayOf(now) } });
      if ((day?.confirm ?? 0) + (day?.reset ?? 0) >= roomFor("RESET", limits)) return "total";
      const row = await tx.rateLimitBucket.findUnique({ where: { key: bucket(account) } });
      const used = row && row.windowStart.getTime() === windowStart(account.name, now).getTime() ? row.count : 0;
      if (used >= limits.phoneCodePerUserDay) return "account";
      await addOne(tx, account, now);
      await addToDay(tx, "RESET", now);
      return null;
    }, WRITE_TRANSACTION_OPTIONS);
    if (reason) {
      await countRefusal(db, reason, now).catch(logBestEffort("phone code refusal count"));
      return false;
    }
    await tellMarks(db, limits, now);
    return true;
  } catch (error) {
    logBestEffort("phone code turn")(error);
    return false;
  }
}

/** Where a request would stand now, for a page that is opened or refreshed. Counts nothing; null = it may be asked. */
export async function codeWait(db: Db, input: CodeRequest, now: Date = new Date()): Promise<CodeRefused | null> {
  try {
    const refusal = told((await standing(db, input, await limitValues(), now)).refusals);
    return refusal ? { ok: false, error: "refused", ...refusal } : null;
  } catch (error) {
    logBestEffort("phone code wait")(error);
    return { ok: false, error: "unavailable" };
  }
}

/** Whether KayEdu stopped all codes. */
export async function codesPaused(db: Db): Promise<boolean> {
  return (await db.phoneCodePause.findUnique({ where: { id: 1 } })) !== null;
}

/** A right code: the number is somebody's who reads it, so its count starts again. */
export async function codeAnswered(db: Db, phone: string): Promise<void> {
  await db.phoneCodeState.updateMany({ where: { phone }, data: { unanswered: 0, stoppedUntil: null } });
}

/** The message did not go out: the platform's day gets its place back and, except for a reset, the number too. */
export async function codeNotDelivered(db: PrismaClient, input: { phone: string; purpose: PhoneCodePurpose }, now: Date): Promise<void> {
  const limits = await limitValues();
  await db.$transaction(async (tx) => {
    await lockCodes(tx);
    const day = dayOf(now);
    if (input.purpose === "RESET") {
      await tx.phoneCodeDay.updateMany({ where: { day, reset: { gt: 0 } }, data: { reset: { decrement: 1 } } });
      return;
    }
    await tx.phoneCodeDay.updateMany({ where: { day, confirm: { gt: 0 } }, data: { confirm: { decrement: 1 } } });
    await tx.phoneCodeState.updateMany({ where: { phone: input.phone, unanswered: { gt: 0 } }, data: { unanswered: { decrement: 1 } } });
    await tx.phoneCodeState.updateMany({ where: { phone: input.phone, unanswered: { lt: limits.phoneCodeUnanswered } }, data: { stoppedUntil: null } });
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── KayEdu's side: the day's marks, the switch, the figures ───────────────────

/** What Sentry is told at 80 and 100 %: a fixed name and a code, nothing else. */
class PhoneCodesUsedUp extends Error {
  readonly code: string;
  constructor(level: PhoneCodeLevel) {
    super("The day's phone codes are running out.");
    this.name = "PhoneCodesUsedUp";
    this.code = `phone-codes-${level}`;
  }
}

/** Where the reports go; a gate puts its own here to count them. */
export const codeAlerts = { report: (error: Error): Promise<void> => reportServerError(error, {}) };

/**
 * The code that passed 50, 80 or 100 % of the day tells KayEdu's admins, once
 * for each mark, and only the highest when it passed two. After the code is
 * counted and never in its way: if this fails, the next code tells it.
 */
async function tellMarks(db: PrismaClient, limits: LimitValues, now: Date): Promise<void> {
  try {
    const day = dayOf(now);
    const row = await db.phoneCodeDay.findUnique({ where: { day } });
    if (!row) return;
    const percent = ((row.confirm + row.reset) * 100) / limits.phoneCodeTotalPerDay;
    const level = [...PHONE_CODE_LEVELS].reverse().find((mark) => percent >= Number(mark));
    if (!level || row.noticed >= Number(level)) return;
    const told = await db.$transaction(async (tx) => {
      const { count } = await tx.phoneCodeDay.updateMany({ where: { day, noticed: { lt: Number(level) } }, data: { noticed: Number(level) } });
      if (count !== 1) return false;
      const admins = await tx.user.findMany({ where: { isPlatformAdmin: true, bannedAt: null }, select: { id: true } });
      const key = dateKey(day);
      await notify(
        tx,
        admins.map(({ id }) => ({
          userId: id,
          kind: "PHONE_CODES_USED" as const,
          centerId: null,
          payload: { day: key, level },
          dedupeKey: dedupeKeys.phoneCodesUsed(key, level),
        })),
      );
      return true;
    }, WRITE_TRANSACTION_OPTIONS);
    if (told && level !== "50") await codeAlerts.report(new PhoneCodesUsedUp(level));
  } catch (error) {
    logBestEffort("phone code marks")(error);
  }
}

export const PHONE_CODE_AUDIT_ACTIONS = { pause: "platform.codes.pause", resume: "platform.codes.resume" } as const;

/**
 * **Stop all codes**, and start them again (D-FIX2-7) — a platform admin's,
 * audited. It takes the gate's own lock, so once it answers no request that was
 * under way can still be counted as allowed.
 */
export async function setCodesPaused(
  db: PrismaClient,
  input: { actorUserId: string | null | undefined; paused: boolean; now?: Date },
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "forbidden" }> {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    if (!input.actorUserId || !(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false as const, error: "forbidden" as const };
    await lockCodes(tx);
    const before = await codesPaused(tx);
    if (before === input.paused) return { ok: true as const, changed: false };
    if (input.paused) await tx.phoneCodePause.create({ data: { id: 1, pausedAt: now, pausedById: input.actorUserId } });
    else await tx.phoneCodePause.delete({ where: { id: 1 } });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId,
      action: input.paused ? PHONE_CODE_AUDIT_ACTIONS.pause : PHONE_CODE_AUDIT_ACTIONS.resume,
      entityType: "PhoneCodePause",
      entityId: "1",
    });
    return { ok: true as const, changed: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * "Let them ask again" (`letUserAskAgain`, lib/db/admin-users.ts): this number's
 * wait, stop and count, and its account's own count, start from nothing — once.
 * The browser's, the network's and the platform's stay.
 */
export async function clearCodeWaits(tx: Tx, input: { phone: string; userId: string }): Promise<void> {
  await lockCodes(tx);
  await tx.phoneCodeState.deleteMany({ where: { phone: input.phone } });
  await tx.rateLimitBucket.deleteMany({
    where: {
      key: {
        in: [
          bucket({ name: "phoneCodePerPhoneDay", key: input.phone }),
          bucket({ name: "resetPerPhone", key: input.phone }),
          bucket({ name: "phoneCodePerUserDay", key: input.userId }),
        ],
      },
    },
  });
}

export type PhoneCodeTracker = {
  /** Codes used of today's limit, and how many of them were for what. */
  used: number;
  limit: number;
  /** Where sign-up and Account stop: the rest is for resets. */
  confirmLimit: number;
  confirm: number;
  reset: number;
  failed: number;
  refused: { reason: CodeRefusal; count: number }[];
  /** When the count starts again. */
  startsAgainAt: Date;
  pausedAt: Date | null;
  /** The last 30 days, today first — every day, with its codes and those that were not delivered. */
  days: { day: Date; codes: number; failed: number }[];
  /** Messages WhatsApp charges for, today and over the 30 days. */
  paidToday: number;
  paidMonth: number;
};

/** The console's figures (UTC days). Counts only. */
export async function phoneCodeTracker(db: Db, now: Date = new Date()): Promise<PhoneCodeTracker> {
  const today = dayOf(now);
  const [limits, rows, refusals, pause] = await Promise.all([
    limitValues(),
    db.phoneCodeDay.findMany({ where: { day: { gt: new Date(today.getTime() - 30 * DAY_MS), lte: today } } }),
    db.phoneCodeRefusal.findMany({ where: { day: today, count: { gt: 0 } } }),
    db.phoneCodePause.findUnique({ where: { id: 1 } }),
  ]);
  const byDay = new Map(rows.map((row) => [row.day.getTime(), row]));
  const current = byDay.get(today.getTime());
  return {
    used: (current?.confirm ?? 0) + (current?.reset ?? 0),
    limit: limits.phoneCodeTotalPerDay,
    confirmLimit: roomFor("CONFIRM", limits),
    confirm: current?.confirm ?? 0,
    reset: current?.reset ?? 0,
    failed: current?.failed ?? 0,
    refused: CODE_REFUSALS.flatMap((reason) => {
      const row = refusals.find((found) => found.reason === reason);
      return row ? [{ reason, count: row.count }] : [];
    }),
    startsAgainAt: nextDay(now),
    pausedAt: pause?.pausedAt ?? null,
    days: Array.from({ length: 30 }, (_, index) => {
      const day = new Date(today.getTime() - index * DAY_MS);
      const row = byDay.get(day.getTime());
      // Before FIX2 only the paid messages were counted.
      return { day, codes: Math.max((row?.confirm ?? 0) + (row?.reset ?? 0), row?.sent ?? 0), failed: row?.failed ?? 0 };
    }),
    paidToday: current?.sent ?? 0,
    paidMonth: rows.reduce((sum, row) => sum + row.sent, 0),
  };
}
