import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

import type { PhoneCodePurpose, Prisma, PrismaClient } from "@prisma/client";

// Relative imports only: `npm run check:phone-verification` runs this module
// outside the Next.js runtime.
import { PHONE_CODE } from "../limits.ts";
import { logBestEffort } from "../log.ts";
import { currentPhoneCodeSender, type PhoneCodeSender } from "../phone-code/index.ts";
import { askForCode, codeAnswered, codeNotDelivered, takeTurn, type CodeRefused, type CodeTurn } from "./phone-code-gate.ts";

/**
 * **Phone codes (GO2, D-GO2)** — the only place one is made, stored or checked.
 *
 * Six digits, ten minutes, five tries (`PHONE_CODE`, lib/limits.ts). One live
 * code per phone: a new one replaces the last. Only a salted hash is stored,
 * compared in constant time, and every try is counted in the database before
 * the answer is known — so two tries at once cannot both be the fifth. A code
 * belongs to one account and one purpose. Never logged, never in an audit row.
 *
 * Whether one may be sent at all is the gate's answer (FIX2,
 * lib/db/phone-code-gate.ts): `sendPhoneCode` asks it first, always.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const scryptAsync = promisify(scrypt) as (secret: string, salt: string, length: number) => Promise<Buffer>;
const HASH_BYTES = 32;
const DAY_MS = 24 * 60 * 60 * 1000;

async function hashCode(code: string, salt: string): Promise<string> {
  return `${salt}:${(await scryptAsync(code, salt, HASH_BYTES)).toString("hex")}`;
}

async function matchesHash(code: string, stored: string): Promise<boolean> {
  const [salt, hex] = stored.split(":");
  const expected = Buffer.from(hex ?? "", "hex");
  const actual = await scryptAsync(code, salt, HASH_BYTES);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export type SendPhoneCodeInput = {
  phone: string;
  userId: string;
  purpose: PhoneCodePurpose;
  locale: "ar" | "en";
  /** The client address, for its limit; null = a caller that has none (a gate). */
  ip: string | null;
  /** The signed browser id, for its limit; null = a caller that has none. */
  browser?: string | null;
  /** A reset that already asked the gate (`requestPasswordReset`): only the half that names the account is left. */
  turn?: CodeTurn;
};

export type SendPhoneCodeResult =
  /** `onScreen` only in test mode (`lib/phone-code/screen.ts`); `nextAt` — when the next one may be asked. */
  | { ok: true; nextAt: Date | null; onScreen?: string }
  | { ok: false; error: "off" | "notSent" }
  | CodeRefused;

/** Makes a code for this account and number, and sends it — once the gate has let it through. */
export async function sendPhoneCode(
  db: PrismaClient,
  input: SendPhoneCodeInput,
  env: Record<string, string | undefined> = process.env,
  sender: PhoneCodeSender | null = currentPhoneCodeSender(env),
  now: Date = new Date(),
): Promise<SendPhoneCodeResult> {
  if (!sender) return { ok: false, error: "off" };
  let nextAt: Date | null = null;
  if (input.turn) {
    // Refused here is silent: the person was already answered.
    if (!(await takeTurn(db, input.turn, input, now))) return { ok: false, error: "notSent" };
  } else {
    const asked = await askForCode(db, input, now);
    if (!asked.ok) return asked;
    nextAt = asked.nextAt;
  }

  const code = String(randomInt(0, 10 ** PHONE_CODE.digits)).padStart(PHONE_CODE.digits, "0");
  const codeHash = await hashCode(code, randomBytes(16).toString("hex"));
  const row = {
    userId: input.userId,
    purpose: input.purpose,
    codeHash,
    tries: 0,
    createdAt: now,
    expiresAt: new Date(now.getTime() + PHONE_CODE.minutes * 60_000),
    usedAt: null,
  };
  await db.phoneCode.upsert({ where: { phone: input.phone }, create: { phone: input.phone, ...row }, update: row });

  const sent = await sender.send({ phone: input.phone, code, locale: input.locale, minutes: PHONE_CODE.minutes });
  if (sender.paid) await countSend(db, sent.ok, now).catch(logBestEffort("phone code count"));
  await db.phoneCode.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - DAY_MS) } } }).catch(logBestEffort("phone code prune"));
  if (sent.ok) return sent.onScreen ? { ok: true, nextAt, onScreen: sent.onScreen } : { ok: true, nextAt };
  // Nobody received it, so nobody may use it.
  await db.phoneCode.deleteMany({ where: { phone: input.phone, codeHash } });
  await codeNotDelivered(db, input, now).catch(logBestEffort("phone code not delivered"));
  return { ok: false, error: "notSent" };
}

/** KayEdu pays for each message: a count per day (UTC), never a number. */
async function countSend(db: Db, sent: boolean, now: Date): Promise<void> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  await db.phoneCodeDay.upsert({
    where: { day },
    create: { day, sent: sent ? 1 : 0, failed: sent ? 0 : 1 },
    update: sent ? { sent: { increment: 1 } } : { failed: { increment: 1 } },
  });
}

/** A code that was right, and has not been spent yet. */
export type LivePhoneCode = { id: string; codeHash: string };

/**
 * Whether this is the live code of this account and number. One answer for
 * every "no" — wrong, expired, used, too many tries, never sent — and the same
 * work for each, so an answer says nothing about whether a code exists.
 */
export async function checkPhoneCode(
  db: Db,
  input: { phone: string; userId: string | null; purpose: PhoneCodePurpose; code: string },
  now: Date = new Date(),
): Promise<LivePhoneCode | null> {
  // One UPDATE … RETURNING: the try is counted and the row read in one step.
  const [live] = input.userId
    ? await db.phoneCode.updateManyAndReturn({
        where: { phone: input.phone, userId: input.userId, purpose: input.purpose, usedAt: null, expiresAt: { gt: now }, tries: { lt: PHONE_CODE.tries } },
        data: { tries: { increment: 1 } },
        select: { id: true, codeHash: true },
      })
    : [];
  const right = await matchesHash(input.code, live?.codeHash ?? `none:${"0".repeat(HASH_BYTES * 2)}`);
  if (!live || !right) return null;
  await codeAnswered(db, input.phone);
  return live;
}

/** Whether a code this account was sent can still be typed — so a refreshed page shows the field again. */
export async function phoneCodeWaiting(db: Db, input: { phone: string; userId: string; purpose: PhoneCodePurpose }, now: Date = new Date()): Promise<boolean> {
  return (await db.phoneCode.count({ where: { ...input, usedAt: null, expiresAt: { gt: now }, tries: { lt: PHONE_CODE.tries } } })) > 0;
}

/** Spends a right code: true for exactly one caller, however many hold it. */
export async function spendPhoneCode(db: Db, live: LivePhoneCode, now: Date = new Date()): Promise<boolean> {
  const spent = await db.phoneCode.updateMany({ where: { ...live, usedAt: null }, data: { usedAt: now } });
  return spent.count === 1;
}

/** Gives a spent code back: the step it paid for did not happen (a password that was refused). */
export async function returnPhoneCode(db: Db, live: LivePhoneCode): Promise<void> {
  await db.phoneCode.updateMany({ where: live, data: { usedAt: null } });
}

/** Removes a spent code — the number has no reason to stay. */
export async function forgetPhoneCode(db: Db, live: LivePhoneCode): Promise<void> {
  await db.phoneCode.deleteMany({ where: live });
}
