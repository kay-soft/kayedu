import { randomBytes, randomUUID } from "node:crypto";

import type { PhoneCodePurpose, PrismaClient, User } from "@prisma/client";

import { newBrowserId, readBrowserId } from "../../lib/auth/browser-id.ts";
import { requestPasswordReset } from "../../lib/auth/password-reset.ts";
import { phoneVerificationOn } from "../../lib/auth/phone-verification.ts";
import { confirmAccountPhone } from "../../lib/db/account-link.ts";
import { accountByConfirmedPhone } from "../../lib/db/account.ts";
import { letUserAskAgain } from "../../lib/db/admin-users.ts";
import { forbiddenAuditKey } from "../../lib/db/audit-row.ts";
import {
  askForCode,
  codeAlerts,
  codeAnswered,
  codeWait,
  codesPaused,
  phoneCodeTracker,
  setCodesPaused,
  takeTurn,
} from "../../lib/db/phone-code-gate.ts";
import { sendPhoneCode, type SendPhoneCodeResult } from "../../lib/db/phone-codes.ts";
import { LIMITS } from "../../lib/limits.ts";
import type { PhoneCodeSender } from "../../lib/phone-code/index.ts";
import { codeWaitOf } from "../../lib/phone-code/wait.ts";
import { sameJson } from "./same-json.ts";

/**
 * FIX2 (D-FIX2) — the limits on phone codes, for `check:phone-verification`:
 * each one alone and one below it, many requests at once, the day's last codes,
 * the same answer with and without an account, the switch, a stopped number
 * after 24 hours, and the day's marks.
 *
 * Everything happens on days of 2001, each its own, so it never meets a real
 * day's count, and `forgetFix2` leaves nothing behind. No message is sent.
 */
export type Fix2World = {
  prisma: PrismaClient;
  check: (name: string, passed: boolean, detail?: string) => void;
  env: Record<string, string>;
  freePhone: () => Promise<string>;
  newIp: () => string;
  signUp: (tag: string, phone: string | null, env?: Record<string, string>) => Promise<User>;
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const dayOf = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

/**
 * As if the waits of these numbers and accounts had passed: the other journeys
 * of a gate ask for many codes in a row, and this is not what they test.
 */
export async function forgetWaits(prisma: PrismaClient, keys: string[]): Promise<void> {
  await prisma.phoneCodeState.deleteMany({ where: { phone: { in: keys } } });
  await prisma.rateLimitBucket.deleteMany({
    where: { OR: keys.flatMap((key) => ["phoneCodePerPhoneDay", "phoneCodePerUserDay", "resetPerPhone"].map((name) => ({ key: `${name}:${key}` }))) },
  });
}

/** A gate's codes are not the day's: today's counts go back to what they were. */
export async function keepCodeDay(prisma: PrismaClient): Promise<() => Promise<void>> {
  const day = dayOf(new Date());
  const [row, refusals] = await Promise.all([prisma.phoneCodeDay.findUnique({ where: { day } }), prisma.phoneCodeRefusal.findMany({ where: { day } })]);
  return async () => {
    if (row) await prisma.phoneCodeDay.upsert({ where: { day }, create: row, update: row });
    else await prisma.phoneCodeDay.deleteMany({ where: { day } });
    await prisma.phoneCodeRefusal.deleteMany({ where: { day } });
    if (refusals.length > 0) await prisma.phoneCodeRefusal.createMany({ data: refusals });
  };
}

const TEST_YEAR = { gte: new Date(Date.UTC(2001, 0, 1)), lt: new Date(Date.UTC(2002, 0, 1)) };
export async function forgetFix2(prisma: PrismaClient): Promise<void> {
  await prisma.phoneCodeDay.deleteMany({ where: { day: TEST_YEAR } });
  await prisma.phoneCodeRefusal.deleteMany({ where: { day: TEST_YEAR } });
  await prisma.phoneCodeState.deleteMany({ where: { lastAt: TEST_YEAR } });
  await prisma.rateLimitBucket.deleteMany({ where: { windowStart: TEST_YEAR } });
  await prisma.notification.deleteMany({ where: { kind: "PHONE_CODES_USED", dedupeKey: { startsWith: "phone-codes-used:2001-" } } });
}

let days = 0;
/** 8 in the morning (UTC) of a day no other case uses. */
const newDay = () => new Date(Date.UTC(2001, 2, 1 + (days += 2), 8));

export async function codeLimits(w: Fix2World): Promise<void> {
  const { prisma, check, env, freePhone, newIp, signUp } = w;
  const inbox = new Map<string, string>();
  let sentCount = 0;
  const sender: PhoneCodeSender = {
    name: "meta",
    paid: false,
    async send(message) {
      sentCount += 1;
      inbox.set(message.phone, message.code);
      return { ok: true };
    },
  };
  const failing: PhoneCodeSender = { ...sender, send: async () => ({ ok: false }) };
  type Ask = { phone: string; userId: string; purpose?: PhoneCodePurpose; ip?: string | null; browser?: string | null };
  const send = (ask: Ask, at: Date, by = sender) => sendPhoneCode(prisma, { purpose: "CONFIRM", ip: null, locale: "en", ...ask }, env, by, at);
  /** "ok", or why not. */
  const said = (sent: SendPhoneCodeResult) => (sent.ok ? "ok" : sent.error === "refused" ? sent.reason : sent.error);
  const until = (sent: SendPhoneCodeResult) => (sent.ok ? sent.nextAt : sent.error === "refused" ? sent.until : null)?.getTime();
  const plus = (at: Date, ms: number) => new Date(at.getTime() + ms);
  const bucket = async (name: string, key: string) => (await prisma.rateLimitBucket.findUnique({ where: { key: `${name}:${key}` } }))?.count ?? 0;
  const setDay = (at: Date, row: { confirm?: number; reset?: number }) =>
    prisma.phoneCodeDay.upsert({ where: { day: dayOf(at) }, create: { day: dayOf(at), ...row }, update: { confirm: 0, reset: 0, ...row } });
  const user = await signUp("fix2-main", null);

  console.log("\n3b. FIX2: the waits and the limits");
  check(
    "The numbers are the ones decided: 5 a phone, 8 an account, 10 a browser, 200 and 60 an hour a network, 1,000 for all with the last 100 for resets",
    sameJson(
      [LIMITS.phoneCodePerPhoneDay, LIMITS.phoneCodePerUserDay, LIMITS.phoneCodePerBrowserDay, LIMITS.phoneCodePerIpDay, LIMITS.phoneCodePerIp, LIMITS.phoneCodeTotalPerDay, LIMITS.phoneCodeResetReserve].map((limit) => limit.default),
      [5, 8, 10, 200, 60, 1000, 100],
    ) && LIMITS.phoneCodeTotalPerDay.max === 10_000 && LIMITS.phoneCodePerIp.windowMs === HOUR,
  );

  // The waits. A right code is typed in between, so the number is never stopped.
  {
    const phone = await freePhone();
    const steps = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR];
    let at = newDay();
    const answers: boolean[] = [];
    for (const step of steps) {
      const sent = await send({ phone, userId: user.id }, at);
      const early = await send({ phone, userId: user.id }, plus(at, step - SECOND));
      answers.push(sent.ok && until(sent) === at.getTime() + step && said(early) === "wait" && until(early) === at.getTime() + step);
      await codeAnswered(prisma, phone);
      at = plus(at, step);
    }
    check("A phone waits 1 minute, then 5, then 30, then 2 hours; one second before it is refused, at the time it is not", answers.every(Boolean), JSON.stringify(answers));
    const fifth = await send({ phone, userId: user.id }, at);
    await codeAnswered(prisma, phone);
    const other = await signUp("fix2-other", null);
    const sixth = await send({ phone, userId: other.id }, plus(at, 3 * HOUR));
    check("The 5th code of the day goes out and the 6th does not, whoever asks", fifth.ok && said(sixth) === "phone" && until(sixth) === dayOf(at).getTime() + DAY, `${said(fifth)} ${said(sixth)}`);
    check("…a refused request is not counted", (await bucket("phoneCodePerPhoneDay", phone)) === 5 && (await bucket("phoneCodePerUserDay", other.id)) === 0);
    const tomorrow = await send({ phone, userId: other.id }, new Date(dayOf(at).getTime() + DAY + HOUR));
    check("…and tomorrow the count starts again, with the first wait", tomorrow.ok && until(tomorrow) === dayOf(at).getTime() + DAY + HOUR + MINUTE);

    const late = await freePhone();
    const night = new Date(dayOf(newDay()).getTime() + DAY - 5 * MINUTE);
    for (const minutes of [-60, -50, -40, 0]) {
      await send({ phone: late, userId: other.id }, plus(night, minutes * MINUTE));
      await codeAnswered(prisma, late);
    }
    check("A wait goes on past midnight", said(await send({ phone: late, userId: other.id }, plus(night, HOUR))) === "wait");
  }

  // One account, one browser, one network: each alone, with a new number every time.
  {
    const at = newDay();
    const one = await signUp("fix2-account", null);
    const byAccount: string[] = [];
    for (let index = 0; index < 9; index += 1) byAccount.push(said(await send({ phone: await freePhone(), userId: one.id }, at)));
    check("An account gets 8 a day: the 9th is refused, for a new number too", byAccount.slice(0, 8).every((answer) => answer === "ok") && byAccount[8] === "account", byAccount.join());

    // `askForCode` alone from here on: hundreds of requests, and no code to hash.
    const ask = async (extra: { ip?: string | null; browser?: string | null }, when = at) => {
      const answer = await askForCode(prisma, { phone: await freePhone(), userId: randomUUID(), purpose: "CONFIRM", ip: null, ...extra }, when);
      return answer.ok ? "ok" : answer.error === "refused" ? answer.reason : answer.error;
    };
    const browser = randomBytes(16).toString("base64url");
    const byBrowser: string[] = [];
    for (let index = 0; index < 11; index += 1) byBrowser.push(await ask({ browser }));
    check("A browser gets 10 a day, whatever the account and the number", byBrowser.slice(0, 10).every((answer) => answer === "ok") && byBrowser[10] === "browser", byBrowser.join());

    const ip = newIp();
    const day = newDay();
    const byNetwork: string[] = [];
    for (let index = 0; index < 61; index += 1) byNetwork.push(await ask({ ip, browser: randomBytes(16).toString("base64url") }, day));
    check("A new cookie each time gives nothing more: the network's 61st in an hour is refused", byNetwork.slice(0, 60).every((answer) => answer === "ok") && byNetwork[60] === "network", byNetwork.slice(58).join());
    await prisma.rateLimitBucket.update({ where: { key: `phoneCodePerIpDay:${ip}` }, data: { count: 199 } });
    const later = plus(day, 2 * HOUR);
    check("…and so is its 201st in a day, in an hour that is still open", (await ask({ ip }, later)) === "ok" && (await ask({ ip }, later)) === "network" && (await bucket("phoneCodePerIp", ip)) === 1);
    const samePhone = await freePhone();
    const cookies: string[] = [];
    for (let index = 0; index < 3; index += 1) cookies.push(said(await send({ phone: samePhone, userId: user.id, browser: randomBytes(16).toString("base64url") }, day)));
    check("…nor does it for one phone", sameJson(cookies, ["ok", "wait", "wait"]), cookies.join());
  }

  // Many at the same moment.
  {
    const at = newDay();
    const phone = await freePhone();
    const before = sentCount;
    const onePhone = await Promise.all(Array.from({ length: 20 }, () => send({ phone, userId: user.id }, at)));
    check("20 requests at once for one phone: exactly one message", onePhone.filter((sent) => sent.ok).length === 1 && sentCount === before + 1 && (await bucket("phoneCodePerPhoneDay", phone)) === 1, onePhone.map(said).join());
    const ip = newIp();
    const phones = await Promise.all(Array.from({ length: 20 }, () => freePhone()));
    const requests = (when: Date) => Promise.all(phones.map((number) => askForCode(prisma, { phone: number, userId: randomUUID(), purpose: "CONFIRM", ip }, when)));
    const all = await requests(at);
    check("20 at once for 20 phones on one network: all 20, and all 20 are counted", all.every((answer) => answer.ok) && (await bucket("phoneCodePerIp", ip)) === 20);
    const next = plus(at, HOUR);
    await prisma.rateLimitBucket.update({ where: { key: `phoneCodePerIp:${ip}` }, data: { windowStart: new Date(next.getTime() - (next.getTime() % HOUR)), count: 53 } });
    check("…with 7 left in the hour, exactly 7", (await requests(next)).filter((answer) => answer.ok).length === 7 && (await bucket("phoneCodePerIp", ip)) === 60);
    const full = newDay();
    await setDay(full, { confirm: 895 });
    check("…and with 5 left in the day for sign-up, exactly 5", (await requests(full)).filter((answer) => answer.ok).length === 5);
  }

  // A number that never answers.
  {
    let at = newDay();
    const start = at;
    const phone = await freePhone();
    const stopped = await signUp("fix2-stopped", phone);
    for (const minutes of [0, 1]) await send({ phone, userId: stopped.id }, plus(start, minutes * MINUTE));
    at = plus(start, 10 * MINUTE);
    const third = await send({ phone, userId: stopped.id }, at);
    const refused = await send({ phone, userId: stopped.id }, plus(at, DAY - SECOND));
    check("3 codes in a row that nobody typed stop the number for 24 hours, and the 3rd says so", third.ok && until(third) === at.getTime() + DAY && said(refused) === "stopped" && until(refused) === at.getTime() + DAY, said(refused));
    const after = await send({ phone, userId: stopped.id }, plus(at, DAY));
    check("After 24 hours it may ask again, and its count starts from nothing", after.ok && (await prisma.phoneCodeState.findUniqueOrThrow({ where: { phone } })).unanswered === 1);

    const answering = await freePhone();
    const owner = await signUp("fix2-answering", answering);
    const day = newDay();
    for (const minutes of [0, 1, 10]) await send({ phone: answering, userId: owner.id }, plus(day, minutes * MINUTE));
    const typed = await confirmAccountPhone(prisma, { userId: owner.id, code: inbox.get(answering)! }, env, plus(day, 11 * MINUTE));
    const state = await prisma.phoneCodeState.findUniqueOrThrow({ where: { phone: answering } });
    check("The right code, even the 3rd, starts the count again and ends the stop; the wait stays", typed.ok && state.unanswered === 0 && state.stoppedUntil === null && state.nextAt.getTime() === plus(day, 40 * MINUTE).getTime());

    const broken = await freePhone();
    const quiet = newDay();
    const outcomes: string[] = [];
    for (const minutes of [0, 1, 10]) outcomes.push(said(await send({ phone: broken, userId: user.id }, plus(quiet, minutes * MINUTE), failing)));
    const left = await prisma.phoneCodeState.findUniqueOrThrow({ where: { phone: broken } });
    check(
      "A message WhatsApp could not deliver does not count towards it, and gives the day its place back",
      outcomes.every((answer) => answer === "notSent") && left.unanswered === 0 && left.stoppedUntil === null && (await prisma.phoneCodeDay.findUniqueOrThrow({ where: { day: dayOf(quiet) } })).confirm === 0,
      `${outcomes.join()} ${left.unanswered}`,
    );
  }

  // The day's last codes.
  {
    const at = newDay();
    await setDay(at, { confirm: 899 });
    const last = await send({ phone: await freePhone(), userId: user.id }, at);
    const over = await send({ phone: await freePhone(), userId: user.id }, at);
    check("Sign-up and Account get 900 of the 1,000; the next is refused until the next day", last.ok && said(over) === "total" && until(over) === dayOf(at).getTime() + DAY, `${said(last)} ${said(over)}`);
    await setDay(at, { confirm: 900, reset: 99 });
    const reset = await send({ phone: await freePhone(), userId: user.id, purpose: "RESET" }, at);
    const none = await send({ phone: await freePhone(), userId: user.id, purpose: "RESET" }, at);
    check("The last 100 are only for resets: the 1,000th goes out, and nothing after it", reset.ok && said(none) === "total", `${said(reset)} ${said(none)}`);
  }

  await sameAnswers(w, { sender, failing, inbox });
  await stopAllCodes(w, { sender, inbox });
  await marks(w);
  await letThemAskAgain(w, sender);

  // If the count cannot be read, nothing is sent.
  {
    const down = new Proxy(prisma, {
      get: (target, key) => {
        if (key === "$transaction") return () => Promise.reject(new Error("down"));
        const value = Reflect.get(target, key) as unknown;
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    const kept = console.error;
    console.error = () => undefined;
    const before = sentCount;
    const answer = await sendPhoneCode(down, { phone: await freePhone(), userId: user.id, purpose: "CONFIRM", locale: "en", ip: null }, env, sender, newDay());
    console.error = kept;
    check("When the count cannot be written, nothing is sent", !answer.ok && answer.error === "unavailable" && sentCount === before);
  }

  // The browser's id.
  {
    const secret = { SUPABASE_SERVICE_ROLE_KEY: "gate-secret" };
    const made = newBrowserId(secret)!;
    check(
      "The browser id is random and signed: a changed one, another key's or a made-up one is no id",
      readBrowserId(made.value, secret) === made.id &&
        newBrowserId(secret)!.id !== made.id &&
        [`${made.value}x`, `x${made.value.slice(1)}`, made.id, `${made.id}.`, "", undefined, `${made.value}.x`].every((value) => readBrowserId(value, secret) === null || value === made.value) &&
        readBrowserId(made.value, { SUPABASE_SERVICE_ROLE_KEY: "another" }) === null &&
        newBrowserId({}) === null,
    );
    check("…and it holds nothing about the person or the key", !made.value.includes("gate") && made.value.length < 80);
  }

  const seconds = codeWaitOf({ reason: "wait", until: new Date(10_500) }, new Date(1_000));
  check("The page gets the seconds that are left, from the server's clock", sameJson(seconds, { reason: "wait", seconds: 10 }) && codeWaitOf({ reason: "paused", until: null }).seconds === null);
}

/** "Forgot password?": what a stranger sees is the same with and without an account. */
async function sameAnswers(w: Fix2World, s: { sender: PhoneCodeSender; failing: PhoneCodeSender; inbox: Map<string, string> }): Promise<void> {
  const { prisma, check, env, freePhone, newIp, signUp } = w;
  console.log("\n3c. FIX2: the answer to \"Forgot password?\" says nothing new");
  const port = { sendResetLink: async () => true };
  const plus = (at: Date, ms: number) => new Date(at.getTime() + ms);
  /** Asks at each of these times and gives every answer back, with the times counted from the start. */
  const talk = async (phone: string, start: Date, minutes: number[], by = s.sender) => {
    const heard: unknown[] = [];
    let sent = 0;
    for (const minute of minutes) {
      const now = plus(start, minute * MINUTE);
      const answer = await requestPasswordReset(prisma, port, { contact: { kind: "phone", value: phone }, locale: "en", ip: newIp(), browser: randomUUID() }, env, { sender: by, now });
      s.inbox.delete(phone);
      if (answer.ok) heard.push({ ok: true, next: answer.nextAt!.getTime() - start.getTime(), sent: await answer.send() });
      else heard.push(answer.error === "refused" ? { why: answer.reason, until: answer.until && answer.until.getTime() - start.getTime() } : answer.error);
      if (s.inbox.has(phone)) sent += 1;
    }
    const state = await prisma.phoneCodeState.findUnique({ where: { phone } });
    return { heard, sent, state: state && { ...state, phone: "", nextAt: state.nextAt.getTime() - start.getTime(), stoppedUntil: state.stoppedUntil && state.stoppedUntil.getTime() - start.getTime(), lastAt: state.lastAt.getTime() - start.getTime() } };
  };
  const withAccount = async (tag: string) => {
    const phone = await freePhone();
    const user = await signUp(tag, null);
    await prisma.user.update({ where: { id: user.id }, data: { phone, phoneConfirmedAt: new Date() } });
    return { phone, user };
  };
  const minutes = [0, 0.5, 1, 3, 7, 8, 60, 24 * 60 + 6, 24 * 60 + 8];

  const start = newDay();
  const real = await withAccount("fix2-same");
  const [mine, nobody] = [await talk(real.phone, start, minutes), await talk(await freePhone(), start, minutes)];
  check("Nine requests over a day: the same waits, stops and words for a number with an account and one without", sameJson(mine.heard, nobody.heard) && sameJson(mine.state, nobody.state), JSON.stringify([mine.heard, nobody.heard]));
  check("…and only the account was sent anything", mine.sent > 0 && nobody.sent === 0 && JSON.stringify(mine.heard).includes("stopped") && JSON.stringify(mine.heard).includes("wait"));

  const undelivered = newDay();
  const [failed, none] = [await talk((await withAccount("fix2-failed")).phone, undelivered, minutes, s.failing), await talk(await freePhone(), undelivered, minutes)];
  check("The same when WhatsApp refuses every message", sameJson(failed.heard, none.heard) && sameJson(failed.state, none.state));

  const spent = newDay();
  const busy = await withAccount("fix2-busy");
  await prisma.rateLimitBucket.create({ data: { key: `phoneCodePerUserDay:${busy.user.id}`, windowStart: dayOf(spent), count: LIMITS.phoneCodePerUserDay.default } });
  const [silent, stranger] = [await talk(busy.phone, spent, [0, 2]), await talk(await freePhone(), spent, [0, 2])];
  check("An account that reached its own limit is told nothing: the same answer, and no message", sameJson(silent.heard, stranger.heard) && silent.sent === 0);

  const full = newDay();
  await prisma.phoneCodeDay.create({ data: { day: dayOf(full), confirm: 900, reset: 100 } });
  const [late, later] = [await talk((await withAccount("fix2-full")).phone, full, [0]), await talk(await freePhone(), full, [0])];
  check("When the day is used up, both are refused, with the same words", sameJson(late.heard, later.heard) && JSON.stringify(late.heard).includes("total"));

  // The turn of a request: one message, one number.
  const at = newDay();
  const phone = await freePhone();
  const asked = await askForCode(prisma, { phone, userId: null, purpose: "RESET", ip: null }, at);
  const turn = asked.ok ? asked.turn! : { phone };
  const [wrongPhone, first, second, madeUp] = [
    await takeTurn(prisma, turn, { phone: await freePhone(), userId: real.user.id }, at),
    await takeTurn(prisma, turn, { phone, userId: real.user.id }, at),
    await takeTurn(prisma, turn, { phone, userId: real.user.id }, at),
    await takeTurn(prisma, { phone }, { phone, userId: real.user.id }, at),
  ];
  check("A reset's place is good for one message to its own number, and cannot be made up", !wrongPhone && first && !second && !madeUp);
}

async function stopAllCodes(w: Fix2World, s: { sender: PhoneCodeSender; inbox: Map<string, string> }): Promise<void> {
  const { prisma, check, env, freePhone, newIp, signUp } = w;
  console.log("\n3d. FIX2: Stop all codes");
  const wasPaused = await codesPaused(prisma);
  if (wasPaused) {
    check("Codes are not stopped on this database (start them again, then run this)", false);
    return;
  }
  const admin = await signUp("fix2-admin", null);
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
  const at = newDay();
  const phone = await freePhone();
  const joining = await signUp("fix2-joining", phone);
  const send = (number: string, userId: string, now: Date) => sendPhoneCode(prisma, { phone: number, userId, purpose: "CONFIRM", locale: "en", ip: null }, env, s.sender, now);
  try {
    check("Only a KayEdu admin can stop them", sameJson(await setCodesPaused(prisma, { actorUserId: joining.id, paused: true }), { ok: false, error: "forbidden" }) && sameJson(await setCodesPaused(prisma, { actorUserId: null, paused: true }), { ok: false, error: "forbidden" }) && !(await codesPaused(prisma)));
    await send(phone, joining.id, at);
    const typed = s.inbox.get(phone)!;
    // A reset that was let through a moment before, and not yet sent.
    const resetting = await signUp("fix2-paused-reset", null);
    const theirs = await freePhone();
    await prisma.user.update({ where: { id: resetting.id }, data: { phone: theirs, phoneConfirmedAt: new Date() } });
    const port = { sendResetLink: async () => true };
    const askReset = (number: string) => requestPasswordReset(prisma, port, { contact: { kind: "phone", value: number }, locale: "en", ip: newIp() }, env, { sender: s.sender, now: at });
    const underWay = await askReset(theirs);

    const stopped = await setCodesPaused(prisma, { actorUserId: admin.id, paused: true, now: at });
    check("It is stopped once: pressing again changes nothing", sameJson(stopped, { ok: true, changed: true }) && sameJson(await setCodesPaused(prisma, { actorUserId: admin.id, paused: true }), { ok: true, changed: false }));
    const other = await freePhone();
    const refused = await send(other, joining.id, at);
    check("In the middle of a sign-up nothing more is sent", !refused.ok && refused.error === "refused" && refused.reason === "paused" && refused.until === null && !s.inbox.has(other));
    check("…a page that is opened now says so", sameJson(await codeWait(prisma, { phone: other, userId: joining.id, purpose: "CONFIRM", ip: null }, at), { ok: false, error: "refused", reason: "paused", until: null }));
    if (underWay.ok) await underWay.send();
    const [known, unknown] = [await askReset(theirs), await askReset(await freePhone())];
    check("…a reset under way is not sent either, and a new one is refused the same way with and without an account", !s.inbox.has(theirs) && !known.ok && sameJson(known, unknown) && JSON.stringify(known).includes("paused"));
    const newcomer = await signUp("fix2-newcomer", await freePhone());
    check("…somebody can still sign up, and their number links nothing while it is not confirmed", newcomer.id.length > 0 && phoneVerificationOn(env) && (await accountByConfirmedPhone(prisma, newcomer.phone!, env)) === null);
    check("…and a code that arrived before still works", (await confirmAccountPhone(prisma, { userId: joining.id, code: typed }, env, plusMinute(at))).ok);
    const tracker = await phoneCodeTracker(prisma, at);
    check("The console shows since when, and counts who was refused", tracker.pausedAt?.getTime() === at.getTime() && (tracker.refused.find((row) => row.reason === "paused")?.count ?? 0) === 4, JSON.stringify(tracker.refused));
  } finally {
    await setCodesPaused(prisma, { actorUserId: admin.id, paused: false });
  }
  const again = await send(await freePhone(), joining.id, at);
  check("Started again, codes go out", !(await codesPaused(prisma)) && again.ok);
  const rows = await prisma.auditLog.findMany({ where: { actorUserId: admin.id, action: { startsWith: "platform.codes." } }, orderBy: { createdAt: "asc" } });
  check("Both are audited, for KayEdu alone, with no number", sameJson(rows.map((row) => [row.action, row.centerId, row.before, row.after]), [["platform.codes.pause", null, null, null], ["platform.codes.resume", null, null, null]]));
}
const plusMinute = (at: Date) => new Date(at.getTime() + MINUTE);

/** 50, 80 and 100 %. */
async function marks(w: Fix2World): Promise<void> {
  const { prisma, check, freePhone, signUp } = w;
  console.log("\n3e. FIX2: KayEdu is told");
  const admin = await signUp("fix2-told", null);
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
  const plain = await signUp("fix2-not-told", null);
  const reports: Error[] = [];
  const kept = codeAlerts.report;
  codeAlerts.report = async (error) => void reports.push(error);
  try {
    const ask = async (at: Date, purpose: PhoneCodePurpose = "CONFIRM") => askForCode(prisma, { phone: await freePhone(), userId: randomUUID(), purpose, ip: null }, at);
    const told = (at: Date, userId = admin.id) => prisma.notification.findMany({ where: { userId, kind: "PHONE_CODES_USED", dedupeKey: { contains: at.toISOString().slice(0, 10) } }, orderBy: { createdAt: "asc" } });
    const levels = async (at: Date) => (await told(at)).map((notice) => (notice.payload as { level: string }).level);
    const set = (at: Date, used: { confirm: number; reset: number }) => prisma.phoneCodeDay.updateMany({ where: { day: dayOf(at) }, data: used });
    const at = newDay();
    await prisma.phoneCodeDay.create({ data: { day: dayOf(at), confirm: 498 } });
    await ask(at);
    const before = await levels(at);
    await ask(at);
    await ask(at);
    check("At 499 nothing; the 500th tells KayEdu's admins once, and Sentry nothing", before.length === 0 && sameJson(await levels(at), ["50"]) && reports.length === 0);
    await set(at, { confirm: 799, reset: 0 });
    await Promise.all(Array.from({ length: 6 }, () => ask(at)));
    await ask(at);
    check("The 80 % notice comes once, with six codes at the same moment too, and one line goes to Sentry", sameJson(await levels(at), ["50", "80"]) && reports.length === 1);
    await set(at, { confirm: 900, reset: 99 });
    await ask(at, "RESET");
    check("The last code tells 100 %", sameJson(await levels(at), ["50", "80", "100"]) && reports.length === 2);
    check(
      "The report is a fixed name and a code: no number, no account",
      sameJson(reports.map((error) => [error.name, (error as Error & { code: string }).code, error.message]), [
        ["PhoneCodesUsedUp", "phone-codes-80", "The day's phone codes are running out."],
        ["PhoneCodesUsedUp", "phone-codes-100", "The day's phone codes are running out."],
      ]),
    );
    const jumped = newDay();
    await prisma.phoneCodeDay.create({ data: { day: dayOf(jumped), confirm: 850 } });
    await ask(jumped);
    check("A code that passes two marks tells only the higher one; a new day tells again", sameJson(await levels(jumped), ["80"]));
    check("Nobody but an admin is told, and the notice holds the day and the mark only", (await told(at, plain.id)).length === 0 && (await told(at)).every((notice) => notice.centerId === null && sameJson(Object.keys(notice.payload as object).sort(), ["day", "level"])));
    const tracker = await phoneCodeTracker(prisma, at);
    check(
      "The console's figures: today of the limit, for what, when it starts again, and 30 days",
      tracker.used === 1000 && tracker.limit === 1000 && tracker.confirm === 900 && tracker.reset === 100 && tracker.confirmLimit === 900 && tracker.days.length === 30 && tracker.days[0].codes === 1000 && tracker.startsAgainAt.getTime() === dayOf(at).getTime() + DAY,
      JSON.stringify({ ...tracker, days: tracker.days.slice(0, 2) }),
    );
    check("…and never a number or an account", !/\+20|@|[0-9a-f]{8}-[0-9a-f]{4}/.test(JSON.stringify(tracker)));
  } finally {
    codeAlerts.report = kept;
  }
}

async function letThemAskAgain(w: Fix2World, sender: PhoneCodeSender): Promise<void> {
  const { prisma, check, env, freePhone, newIp, signUp } = w;
  console.log("\n3f. FIX2: Let them ask again");
  const admin = await signUp("fix2-support", null);
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
  const phone = await freePhone();
  const person = await signUp("fix2-stuck", phone);
  const [ip, browser] = [newIp(), randomUUID()];
  const start = newDay();
  const send = (minutes: number) => sendPhoneCode(prisma, { phone, userId: person.id, purpose: "CONFIRM", locale: "en", ip, browser }, env, sender, new Date(start.getTime() + minutes * MINUTE));
  for (const minutes of [0, 1, 10]) await send(minutes);
  const stuck = await send(60);
  const forbidden = await letUserAskAgain(prisma, { actorUserId: person.id, userId: person.id });
  const still = await send(61);
  check("Only an admin can", !stuck.ok && !forbidden.ok && forbidden.error === "forbidden" && !still.ok);
  const done = await letUserAskAgain(prisma, { actorUserId: admin.id, userId: person.id });
  const again = await send(62);
  const next = await send(62.5);
  check("The person may ask at once, and the waits start from the first — once", done.ok && again.ok && again.nextAt?.getTime() === start.getTime() + 63 * MINUTE && !next.ok);
  const count = async (name: string, key: string) => (await prisma.rateLimitBucket.findUniqueOrThrow({ where: { key: `${name}:${key}` } })).count;
  check("…the browser's and the network's counts stay", (await count("phoneCodePerBrowserDay", browser)) === 4 && (await count("phoneCodePerIpDay", ip)) === 4 && (await count("phoneCodePerUserDay", person.id)) === 1);
  const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "platform.user.codes.clear", entityId: person.id } });
  check("Audited with the account's id and nothing else", row.actorUserId === admin.id && row.centerId === null && !JSON.stringify(row).includes(phone.slice(3)) && forbiddenAuditKey(row.after) === null);
  check("An account with no number has nothing to clear", sameJson(await letUserAskAgain(prisma, { actorUserId: admin.id, userId: admin.id }), { ok: false, error: "noPhone" }));
}

