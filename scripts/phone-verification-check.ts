/**
 * Phones, codes and password reset (GO2, D-GO2):
 *
 *   npm run check:phone-verification
 *
 *  1. The switchboard: which sender, which reset ways, and what refuses to start.
 *  2. The senders: WhatsApp's request, the console, test mode; Turnstile's three answers.
 *  3. The code: hashed, 10 minutes, 5 tries, once, two at once, its cost count.
 *  3b-f. FIX2: every wait and limit, many at once, the same answer with and without
 *     an account, Stop all codes, the marks, Let them ask again (scripts/lib/fix2-code-limits.ts).
 *  4. A number belongs to whoever proves it: sign-up, Account, two people waiting.
 *  5. Nothing links unconfirmed: a branch's record, a child, a workspace invitation.
 *  6. Sign-in by phone and "Forgot password?": the 60-day rule, an admin, a used day.
 *  7. "Release this number".
 *  8. The screens and actions, read as source: order of checks, the same answer,
 *     nothing printed, the message's words as in docs/14.
 *
 * No message is ever sent: `gatePrisma` blanks the real keys, and every send
 * here goes to a sender of this file that remembers the code.
 */
import { randomInt, randomUUID } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import type { User } from "@prisma/client";

import { auditRetentionTier, isClassifiedAuditAction } from "../lib/audit-retention.ts";
import { recordPasswordReset } from "../lib/auth/account.ts";
import { resolveAppIdentity } from "../lib/auth/identity-link.ts";
import {
  phoneAloneIsEnough,
  requestPasswordReset,
  resetPasswordByCode,
  resetPasswordByLink,
  resetVisitOpen,
  type PasswordResetPort,
} from "../lib/auth/password-reset.ts";
import {
  enforcePhoneCodeSettings,
  isDeveloperMachine,
  phoneCodeProblems,
  phoneCodeSender,
  phoneVerificationOn,
  resetWays,
} from "../lib/auth/phone-verification.ts";
import { enforceProductionAuthSettings } from "../lib/auth/production-guard.ts";
import { readSessionClaims } from "../lib/auth/session-cutoff.ts";
import { checkTurnstile, turnstileSiteKey } from "../lib/auth/turnstile.ts";
import { confirmAccountPhone } from "../lib/db/account-link.ts";
import { accountByConfirmedPhone, phoneHeldByAccount, saveAccountDay, updateAccountProfile, utcDay } from "../lib/db/account.ts";
import { releasePhone } from "../lib/db/admin-users.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import { linkParentsOfProfile } from "../lib/db/family-auto-link.ts";
import { phoneCodeTracker } from "../lib/db/phone-code-gate.ts";
import { checkPhoneCode, sendPhoneCode, spendPhoneCode } from "../lib/db/phone-codes.ts";
import { answerThatsMe, openPhoneQuestions } from "../lib/db/phone-questions.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { LIMITS, PASSWORD_RESET_PHONE_ONLY_DAYS, PASSWORD_RESET_VISIT_MINUTES, PHONE_CODE } from "../lib/limits.ts";
import { consoleSender } from "../lib/phone-code/console.ts";
import { currentPhoneCodeSender, type PhoneCodeSender } from "../lib/phone-code/index.ts";
import { metaMessageBody, metaSender } from "../lib/phone-code/meta.ts";
import { deleteAuditRows } from "./lib/audit-maintenance.ts";
import { codeLimits, forgetFix2, forgetWaits, keepCodeDay } from "./lib/fix2-code-limits.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();
const restoreCodeDay = await keepCodeDay(prisma);
const STEM = "phone-verification-check";
const RUN = `${STEM}-${randomUUID().slice(0, 8)}`;
const ROOT = join(import.meta.dirname, "..");
const DAY = 24 * 60 * 60 * 1000;

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) console.log(`  PASS  ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const read = (path: string) => readSource(join(ROOT, path));
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const body = (path: string, name: string) => {
  const source = code(path);
  const start = source.indexOf(`function ${name}(`);
  return start < 0 ? "" : source.slice(start, source.indexOf("\n}\n", start));
};
const files = (dir: string): string[] =>
  existsSync(join(ROOT, dir))
    ? readdirSync(join(ROOT, dir)).flatMap((name) => {
        const path = `${dir}/${name}`;
        return statSync(join(ROOT, path)).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
      })
    : [];
/** The statement throws, and with this in its message. */
const refuses = (run: () => void, text: RegExp) => {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof Error && text.test(error.message);
  }
};
/** Runs with the console held, and gives back what would have been printed. */
async function printed(run: () => unknown): Promise<string> {
  const lines: string[] = [];
  const kept = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const keep = (...args: unknown[]) => void lines.push(args.map((arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}` : String(arg))).join(" "));
  Object.assign(console, { log: keep, info: keep, warn: keep, error: keep });
  try {
    await run();
  } finally {
    Object.assign(console, kept);
  }
  return lines.join("\n");
}

// ── The world ───────────────────────────────────────────────────────────────

/** Verification on, by WhatsApp, with working email and both link switches. Never the real keys: no sender here calls Meta. */
const ON = {
  WHATSAPP_ACCESS_TOKEN: "gate",
  WHATSAPP_PHONE_NUMBER_ID: "gate",
  TURNSTILE_SITE_KEY: "gate",
  TURNSTILE_SECRET_KEY: "gate",
  REQUIRE_EMAIL_CONFIRMATION: "true",
  SIGNUP_PHONE_AUTOLINK: "true",
  PARENT_PHONE_AUTOLINK: "true",
};
const OFF = { REQUIRE_EMAIL_CONFIRMATION: "true", SIGNUP_PHONE_AUTOLINK: "true", PARENT_PHONE_AUTOLINK: "true" };

const authIds = new Set<string>();
const phones = new Set<string>();
const ips = new Set<string>();
const centerIds = new Set<string>();

/** The last code each number was sent. */
const inbox = new Map<string, string>();
/** A sender that keeps the message instead of sending it. Not "paid": the gate never adds to KayEdu's own cost count. */
const phone: PhoneCodeSender = {
  name: "meta",
  paid: false,
  async send(message) {
    inbox.set(message.phone, message.code);
    return { ok: true };
  },
};

async function freePhone(): Promise<string> {
  for (;;) {
    const value = `+2010${String(randomInt(0, 1e8)).padStart(8, "0")}`;
    if (phones.has(value) || (await prisma.user.findFirst({ where: { OR: [{ phone: value }, { pendingPhone: value }] } }))) continue;
    phones.add(value);
    return value;
  }
}
function newIp(): string {
  const value = `gate-${RUN}-${ips.size}`;
  ips.add(value);
  return value;
}
const email = (tag: string) => `${RUN}-${tag}@kayedu.test`;

/** A real sign-up: Supabase has made the login, and this is its first visit. */
async function signUp(tag: string, typed: string | null, env: Record<string, string> = ON, intent = "PARENT"): Promise<User> {
  const id = randomUUID();
  authIds.add(id);
  const identity = await resolveAppIdentity(
    prisma,
    {
      id,
      email: email(tag),
      created_at: new Date().toISOString(),
      email_confirmed_at: new Date().toISOString(),
      user_metadata: { first_name: "Gate", last_name: tag, first_name_ar: "بوابة", last_name_ar: "اختبار", signup_intent: intent, ...(typed ? { phone: typed } : {}) },
    },
    env,
  );
  if (identity.kind !== "user") throw new Error(`sign-up ${tag}: ${identity.kind}`);
  return identity.user;
}
const reload = (user: { id: string }) => prisma.user.findUniqueOrThrow({ where: { id: user.id } });

/** One code, as if the waits of FIX2 had passed: those are tested in 3b. */
const sendTo = async (user: { id: string }, number: string, now = new Date()) => {
  await forgetWaits(prisma, [number, user.id]);
  return sendPhoneCode(prisma, { phone: number, userId: user.id, purpose: "CONFIRM", locale: "en", ip: null }, ON, phone, now);
};
/** Asks for a code and types it — what "Confirm your phone" does. */
async function confirm(user: { id: string }, number: string) {
  const sent = await sendTo(user, number);
  if (!sent.ok) throw new Error(`send: ${sent.error}`);
  return confirmAccountPhone(prisma, { userId: user.id, code: inbox.get(number)! }, ON);
}
const other = (value: string) => String((Number(value) + 1) % 10 ** PHONE_CODE.digits).padStart(PHONE_CODE.digits, "0");

async function makeBranch(tag: string) {
  const center = await prisma.center.create({ data: { slug: `${RUN}-${tag}`, name: `${RUN} ${tag}`, organization: { create: { name: `${RUN} ${tag}` } } } });
  centerIds.add(center.id);
  return center;
}
let codes = 0;
/** A student a branch registered: a person with no login, and the branch's own record. */
async function makeStudent(centerId: string, tag: string, record: { phone?: string; parentPhone?: string } = {}) {
  const user = await prisma.user.create({ data: { firstName: "Kid", lastName: tag, locale: "en", email: email(tag) } });
  codes += 1;
  const profile = await prisma.studentProfile.create({
    data: scopedData(centerId, { userId: user.id, studentCode: `GO2-${codes}`, firstName: "Kid", lastName: tag, phone: record.phone ?? null, parentPhone: record.parentPhone ?? null }),
  });
  return { user, profile };
}
const childrenOf = (userId: string) => prisma.familyLink.findMany({ where: { parentUserId: userId, status: "ACTIVE" }, select: { studentUserId: true } });
const notices = (userId: string, kind: "PHONE_REMOVED" | "PASSWORD_RESET") => prisma.notification.findMany({ where: { userId, kind } });

async function cleanup() {
  const users = await prisma.user.findMany({
    where: { OR: [{ email: { startsWith: STEM } }, { authId: { in: [...authIds] } }, { phone: { in: [...phones] } }] },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  const centers = await prisma.center.findMany({ where: { slug: { startsWith: STEM } }, select: { id: true } });
  const centerIdList = centers.map((center) => center.id);
  await forgetFix2(prisma);
  await prisma.phoneCodeState.deleteMany({ where: { phone: { in: [...phones] } } });
  await deleteAuditRows(prisma, { OR: [{ actorUserId: { in: ids } }, { entityId: { in: ids } }, { centerId: { in: centerIdList } }] });
  await prisma.phoneRelease.deleteMany({ where: { OR: [{ phone: { in: [...phones] } }, { userId: { in: ids } }] } });
  await prisma.center.deleteMany({ where: { id: { in: centerIdList } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM }, centers: { none: {} } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  const keys = [...ids, ...phones, ...ips, ...authIds, ...users.map((user) => user.id)];
  await prisma.rateLimitBucket.deleteMany({ where: { OR: [...keys.map((key) => ({ key: { endsWith: key } })), { key: { contains: STEM } }] } });
}

// ── 1. The switchboard ──────────────────────────────────────────────────────

const VERCEL = { VERCEL: "1", VERCEL_ENV: "production", NODE_ENV: "production" };

async function switchboard() {
  console.log("\n1. What is on, and what refuses to start");
  check("With nothing set, verification is off and nobody can reset by phone", phoneCodeSender({}) === null && sameJson(resetWays({}), { email: false, phone: false }));
  check("Both WhatsApp keys turn it on; one alone does not", phoneCodeSender(ON) === "meta" && phoneCodeSender({ WHATSAPP_ACCESS_TOKEN: "x" }) === null && phoneCodeSender({ WHATSAPP_PHONE_NUMBER_ID: "x" }) === null);
  check("Reset by email is offered only when email really works", resetWays(OFF).email && !resetWays({ REQUIRE_EMAIL_CONFIRMATION: "false" }).email && !resetWays({}).email);

  const console_ = { PHONE_CODE_CONSOLE: "yes" };
  check("`console` works on a developer's machine", phoneCodeSender(console_) === "console" && isDeveloperMachine({}));
  check(
    "`console` is refused on Vercel (production and preview), on a production deployment, and on a server that is not localhost",
    [
      { ...console_, ...VERCEL },
      { ...console_, VERCEL: "1", VERCEL_ENV: "preview" },
      { ...console_, KAYEDU_ENV: "production" },
      { ...console_, NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://kayedu.example" },
      { ...console_, NODE_ENV: "production" },
    ].every((env) => phoneCodeSender(env) === null && refuses(() => enforcePhoneCodeSettings(env), /PHONE_CODE_CONSOLE/)),
  );

  const screen = { PHONE_CODE_ON_SCREEN: "yes" };
  const demo = { ...screen, ...VERCEL, ALLOW_AUTO_CONFIRM_DEMO: "yes" };
  check("Test mode counts as verification on, on a developer's machine and on Vercel's demo", phoneVerificationOn(screen) && phoneCodeSender(demo) === "screen");
  check("Test mode refuses to start on Vercel without the demo switch, and is off there", refuses(() => enforcePhoneCodeSettings({ ...screen, ...VERCEL }), /ALLOW_AUTO_CONFIRM_DEMO/) && phoneCodeSender({ ...screen, ...VERCEL }) === null);
  check(
    "Test mode refuses to start beside a WhatsApp key, even one alone",
    [{ WHATSAPP_ACCESS_TOKEN: "x" }, { WHATSAPP_PHONE_NUMBER_ID: "x" }, { WHATSAPP_ACCESS_TOKEN: "x", WHATSAPP_PHONE_NUMBER_ID: "y" }].every(
      (keys) => refuses(() => enforcePhoneCodeSettings({ ...demo, ...keys }), /WhatsApp keys/) && phoneCodeSender({ ...demo, ...keys }) === null,
    ),
  );
  check("Test mode refuses to start beside confirmed emails (a real launch)", refuses(() => enforcePhoneCodeSettings({ ...demo, REQUIRE_EMAIL_CONFIRMATION: "true" }), /REQUIRE_EMAIL_CONFIRMATION/) && phoneCodeSender({ ...demo, REQUIRE_EMAIL_CONFIRMATION: "true" }) === null);
  check("Test mode never offers reset by phone on Vercel; a developer's machine does", !resetWays(demo).phone && resetWays(screen).phone);
  check("Only the exact word turns a test sender on", ["true", "1", "YES", ""].every((value) => phoneCodeSender({ PHONE_CODE_ON_SCREEN: value, PHONE_CODE_CONSOLE: value }) === null));
  const start = (env: Record<string, string>) => enforceProductionAuthSettings(env).then(() => "started", (error) => (error instanceof Error ? error.message : "?"));
  // FIX2 (D-FIX2-8): real keys never run without the robot check.
  const { TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY, ...noRobotCheck } = ON;
  check(
    "Real WhatsApp keys without both Turnstile keys do not start, and send nothing",
    [noRobotCheck, { ...noRobotCheck, TURNSTILE_SITE_KEY }, { ...noRobotCheck, TURNSTILE_SECRET_KEY }].every((env) => phoneCodeSender(env) === null && !phoneVerificationOn(env) && refuses(() => enforcePhoneCodeSettings(env), /robot check/)),
  );
  check("…on production and on a preview", /robot check/.test(await start({ ...noRobotCheck, ...VERCEL })) && /robot check/.test(await start({ ...noRobotCheck, VERCEL: "1", VERCEL_ENV: "preview" })));
  check("A clean set-up has no problems, and the start-up guard asks this one", phoneCodeProblems(ON).length === 0 && /phone codes are misconfigured/.test(await start({ ...screen, ...VERCEL, REQUIRE_EMAIL_CONFIRMATION: "true" })));
  check("…on a preview deployment too, which the rest of the guard skips", /PHONE_CODE_CONSOLE/.test(await start({ ...console_, VERCEL: "1", VERCEL_ENV: "preview" })));
}

// ── 2. The senders and Turnstile ────────────────────────────────────────────

async function senders() {
  console.log("\n2. The senders and the bot check");
  const message = { phone: "+201012345678", code: "482913", locale: "ar" as const, minutes: 10 };
  const sentBody = metaMessageBody(message, "kayedu_code");
  check(
    "WhatsApp gets the template, its language, and the code in the text and in the button; the number has no plus",
    sentBody.to === "201012345678" && sentBody.type === "template" && sentBody.template.name === "kayedu_code" && sentBody.template.language.code === "ar" &&
      sameJson(sentBody.template.components.map((part) => part.parameters[0].text), ["482913", "482913"]) && sentBody.template.components[1].sub_type === "url",
  );
  const calls: { url: string; auth: string }[] = [];
  const answer = (status: number, json: unknown) =>
    (async (url: string, init: RequestInit) => {
      calls.push({ url, auth: (init.headers as Record<string, string>).Authorization });
      return new Response(JSON.stringify(json), { status });
    }) as unknown as typeof fetch;
  const env = { WHATSAPP_ACCESS_TOKEN: "secret-token", WHATSAPP_PHONE_NUMBER_ID: "555000" };
  let good = false;
  let bad = true;
  let thrown = true;
  const log = await printed(async () => {
    good = (await metaSender(env, answer(200, { messages: [{ id: "x" }] })).send(message)).ok;
    bad = (await metaSender(env, answer(400, { error: { code: 131026, message: "to 201012345678 failed", error_data: { details: "482913" } } })).send(message)).ok;
    thrown = (await metaSender(env, (async () => { throw new Error("https://graph.facebook.com secret-token 482913"); }) as unknown as typeof fetch).send(message)).ok;
  });
  check("…to Meta's own address, with the key in the header only", calls[0].url === "https://graph.facebook.com/v27.0/555000/messages" && calls[0].auth === "Bearer secret-token");
  check("A refusal or a broken line is \"not sent\", never an error", good && !bad && !thrown);
  check("…and the log holds Meta's number, never the code, the phone or the key", /131026/.test(log) && !/482913|201012345678|secret-token/.test(log), log);

  const lines: string[] = [];
  const onDev = await consoleSender({}, (line) => lines.push(line)).send(message);
  const onVercel = await consoleSender(VERCEL, (line) => lines.push(line)).send(message);
  check("`console` prints the code, never the number, and refuses on a deployment a second time", onDev.ok && !onVercel.ok && lines.length === 1 && /482913/.test(lines[0]) && !/1012345678/.test(lines[0]));
  const shown = await currentPhoneCodeSender({ PHONE_CODE_ON_SCREEN: "yes" })!.send(message);
  const hidden = await Promise.all([phone.send(message), consoleSender({}, () => undefined).send(message), metaSender(env, answer(200, {})).send(message)]);
  inbox.delete(message.phone);
  check("Only test mode's sender ever gives the code back", shown.ok && shown.onScreen === "482913" && hidden.every((sent) => !("onScreen" in sent)));

  const keys = { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret-turnstile" };
  const asked: string[] = [];
  const cloudflare = (json: unknown, status = 200) =>
    (async (_url: string, init: RequestInit) => {
      asked.push(String(init.body));
      return new Response(JSON.stringify(json), { status });
    }) as unknown as typeof fetch;
  check("Turnstile is off, and asks nobody, until both keys are set", (await checkTurnstile(null, "sign_in", { TURNSTILE_SITE_KEY: "x" }, cloudflare({}))) === "ok" && turnstileSiteKey({ TURNSTILE_SECRET_KEY: "x" }) === null && asked.length === 0 && turnstileSiteKey(keys) === "site");
  const results: Record<string, string> = {};
  const botLog = await printed(async () => {
    results.pass = await checkTurnstile("t", "sign_up", keys, cloudflare({ success: true, action: "sign_up" }));
    results.otherForm = await checkTurnstile("t", "sign_up", keys, cloudflare({ success: true, action: "sign_in" }));
    results.missing = await checkTurnstile(null, "sign_up", keys, cloudflare({ success: false, "error-codes": ["missing-input-response"] }));
    results.used = await checkTurnstile("t", "sign_up", keys, cloudflare({ success: false, "error-codes": ["timeout-or-duplicate"] }));
    results.long = await checkTurnstile("t".repeat(2049), "sign_up", keys, cloudflare({ success: true }));
    results.ourKey = await checkTurnstile("t", "sign_up", keys, cloudflare({ success: false, "error-codes": ["invalid-input-secret"] }));
    results.down = await checkTurnstile("t", "sign_up", keys, (async () => { throw new Error("secret-turnstile"); }) as unknown as typeof fetch);
    results.broken = await checkTurnstile("t", "sign_up", keys, cloudflare("nonsense", 502));
  });
  check(
    "A token passes once, on its own form; a missing, used or overlong one fails",
    results.pass === "ok" && results.otherForm === "failed" && results.missing === "failed" && results.used === "failed" && results.long === "failed",
    JSON.stringify(results),
  );
  check("Cloudflare down, broken, or refusing our key is \"unavailable\", and logs no key", results.down === "unavailable" && results.broken === "unavailable" && results.ourKey === "unavailable" && !/secret-turnstile/.test(botLog));
}

// ── 3. The code ─────────────────────────────────────────────────────────────

async function theCode() {
  console.log("\n3. The code");
  const number = await freePhone();
  const user = await signUp("code", number);
  const confirmWith = (typed: string, now = new Date()) => confirmAccountPhone(prisma, { userId: user.id, code: typed }, ON, now);
  const isInvalid = (result: Awaited<ReturnType<typeof confirmWith>>) => !result.ok && result.error === "codeInvalid";

  check("The rules: 6 digits, 10 minutes, 5 tries", sameJson(PHONE_CODE, { digits: 6, minutes: 10, tries: 5 }));
  await sendTo(user, number);
  const first = inbox.get(number)!;
  const row = await prisma.phoneCode.findUniqueOrThrow({ where: { phone: number } });
  check("Six digits, stored as a salted hash only", /^\d{6}$/.test(first) && !JSON.stringify(row).includes(first) && /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(row.codeHash));
  check("A wrong code is refused, and the try is counted", isInvalid(await confirmWith(other(first))) && (await prisma.phoneCode.findUniqueOrThrow({ where: { phone: number } })).tries === 1);

  await sendTo(user, number);
  const second = inbox.get(number)!;
  check("A new code replaces the last: one live code per phone", (await prisma.phoneCode.count({ where: { phone: number } })) === 1 && (first === second || isInvalid(await confirmWith(first))));

  const third = (await sendTo(user, number)) && inbox.get(number)!;
  check("After 10 minutes it is refused", isInvalid(await confirmWith(third, new Date(Date.now() + (PHONE_CODE.minutes * 60 + 1) * 1000))));
  for (let index = 0; index < PHONE_CODE.tries; index += 1) await confirmWith(other(third));
  check("After five wrong tries the right code is refused (the sixth try)", isInvalid(await confirmWith(third)) && (await reload(user)).phoneConfirmedAt === null);

  const fourth = (await sendTo(user, number)) && inbox.get(number)!;
  const stranger = await signUp("code-stranger", null);
  check(
    "A code belongs to its account, its number and its purpose",
    (await checkPhoneCode(prisma, { phone: number, userId: stranger.id, purpose: "CONFIRM", code: fourth })) === null &&
      (await checkPhoneCode(prisma, { phone: number, userId: user.id, purpose: "RESET", code: fourth })) === null &&
      (await checkPhoneCode(prisma, { phone: number, userId: null, purpose: "CONFIRM", code: fourth })) === null,
  );
  const [left, right] = await Promise.all([confirmWith(fourth), confirmWith(fourth)]);
  check("Two tries at once with the right code: exactly one works", [left, right].filter((result) => result.ok).length === 1);
  check("A used code is gone", (await prisma.phoneCode.count({ where: { phone: number } })) === 0 && !(await confirmWith(fourth)).ok);

  const patient = await freePhone();
  const slow = await signUp("code-fifth", patient);
  await sendTo(slow, patient);
  for (let index = 0; index < PHONE_CODE.tries - 1; index += 1) await confirmAccountPhone(prisma, { userId: slow.id, code: other(inbox.get(patient)!) }, ON);
  check("After four wrong tries the fifth may still be right", (await confirmAccountPhone(prisma, { userId: slow.id, code: inbox.get(patient)! }, ON)).ok);

  const racing = await freePhone();
  const racer = await signUp("code-race", racing);
  await sendTo(racer, racing);
  const wrong = other(inbox.get(racing)!);
  await Promise.all(Array.from({ length: 12 }, () => checkPhoneCode(prisma, { phone: racing, userId: racer.id, purpose: "CONFIRM", code: wrong })));
  check("Twelve guesses at once count as five, never more", (await prisma.phoneCode.findUniqueOrThrow({ where: { phone: racing } })).tries === PHONE_CODE.tries);
  const live = await prisma.phoneCode.update({ where: { phone: racing }, data: { tries: 0 }, select: { id: true, codeHash: true } });
  const spends = await Promise.all([spendPhoneCode(prisma, live), spendPhoneCode(prisma, live), spendPhoneCode(prisma, live)]);
  check("A right code is spent once, however many hold it", spends.filter(Boolean).length === 1);

  await forgetWaits(prisma, [racing, racer.id]);
  const failing: PhoneCodeSender = { ...phone, send: async () => ({ ok: false }) };
  const unsent = await sendPhoneCode(prisma, { phone: racing, userId: racer.id, purpose: "CONFIRM", locale: "ar", ip: null }, ON, failing);
  check("A code nobody received is removed, and the page says it was not sent", !unsent.ok && unsent.error === "notSent" && (await prisma.phoneCode.count({ where: { phone: racing } })) === 0);
  check("With verification off no code is made", sameJson(await sendPhoneCode(prisma, { phone: racing, userId: racer.id, purpose: "CONFIRM", locale: "ar", ip: null }, OFF), { ok: false, error: "off" }));
  await forgetWaits(prisma, [racing, racer.id]);
  const screen = await sendPhoneCode(prisma, { phone: racing, userId: racer.id, purpose: "CONFIRM", locale: "ar", ip: null }, { PHONE_CODE_ON_SCREEN: "yes" });
  const silent = await sendTo(racer, racing);
  check("Test mode returns the code to the page; with the switch off no answer holds one", screen.ok && /^\d{6}$/.test(screen.onScreen ?? "") && silent.ok && !("onScreen" in silent));

  // What it costs: counted per day, only for a sender KayEdu pays, never a number.
  const long = new Date(Date.UTC(2001, 1, 3, 10));
  await prisma.phoneCodeDay.deleteMany({ where: { day: utcDay(long) } });
  const payer = await signUp("cost", null);
  const paid = { ...phone, paid: true };
  const cost = async (sender: PhoneCodeSender) => sendPhoneCode(prisma, { phone: await freePhone(), userId: payer.id, purpose: "CONFIRM", locale: "en", ip: null }, ON, sender, long);
  await cost(paid);
  await cost(paid);
  await cost({ ...paid, send: async () => ({ ok: false }) });
  await cost(phone);
  const { paidToday, paidMonth, failed, used } = await phoneCodeTracker(prisma, long);
  const counts = { paidToday, paidMonth, failed, used };
  await prisma.phoneCodeDay.deleteMany({ where: { day: utcDay(long) } });
  check("Paid messages are counted by day, sent and not sent apart; a test sender costs nothing, and the day's limit counts the three that went out", sameJson(counts, { paidToday: 2, paidMonth: 2, failed: 1, used: 3 }), JSON.stringify(counts));
  check("…and the count has no column for a number", !/phone\s|userId/.test(read("prisma/schema.prisma").split("model PhoneCodeDay {")[1].split("}")[0]));
}

// ── 4. A number belongs to whoever proves it ────────────────────────────────

async function ownership() {
  console.log("\n4. A number belongs to whoever proves it");
  const number = await freePhone();
  const squatter = await signUp("squatter", number);
  check("Someone types a number that is not theirs: they hold it, unconfirmed", squatter.phone === number && squatter.phoneConfirmedAt === null);
  check("PROVE IT: before GO2 (and with verification off) the real owner is refused at sign-up", await phoneHeldByAccount(prisma, number, OFF));
  check("With verification on she is not", !(await phoneHeldByAccount(prisma, number, ON)));
  const owner = await signUp("owner", number);
  check("She signs up; the number waits on her account, and the other account keeps it for now", owner.phone === null && owner.pendingPhone === number && (await reload(squatter)).phone === number);
  const proved = await confirm(owner, number);
  const hers = await reload(owner);
  const theirs = await reload(squatter);
  check("She confirms it and it moves to her", proved.ok && hers.phone === number && hers.phoneConfirmedAt !== null && hers.pendingPhone === null);
  check(
    "The other account loses only the phone, and is told once",
    theirs.phone === null && theirs.authId === squatter.authId && theirs.email === squatter.email && theirs.firstName === squatter.firstName && theirs.phoneConfirmedAt === null &&
      (await notices(squatter.id, "PHONE_REMOVED")).length === 1 && (await notices(owner.id, "PHONE_REMOVED")).length === 0,
  );
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "account.phone.confirm", entityId: owner.id } });
  check("Audited with ids only: never the number", !JSON.stringify(audit).includes(number.slice(3)) && forbiddenAuditKey(audit.after) === null && forbiddenAuditKey(audit.before) === null);

  check("A confirmed number is refused at sign-up", await phoneHeldByAccount(prisma, number, ON));
  const thief = await signUp("thief", number);
  check("…and a sign-up that skipped the form gets an account without it", thief.phone === null && thief.pendingPhone === null);
  const details = { firstName: "Gate", lastName: "Person", firstNameAr: "بوابة", lastNameAr: "شخص", contactPhone: null, locale: "en" as const };
  const refused = await updateAccountProfile(prisma, thief.id, { ...details, phone: number }, ON);
  check("…and refused in Account", !refused.ok && refused.fieldErrors.phone === "phoneInUse" && (await reload(owner)).phone === number);

  // The same in Account: a number someone else merely typed.
  const typedByOther = await freePhone();
  const holder = await signUp("holder", typedByOther);
  check("PROVE IT: before GO2 (and with verification off) changing to it in Account is refused", !(await updateAccountProfile(prisma, owner.id, { ...details, phone: typedByOther }, OFF)).ok);
  const accepted = await updateAccountProfile(prisma, owner.id, { ...details, phone: typedByOther }, ON);
  const waiting = await reload(owner);
  check("With verification on it is accepted and waits; the old number is given up and no longer confirmed", accepted.ok && waiting.phone === null && waiting.pendingPhone === typedByOther && waiting.phoneConfirmedAt === null);
  check("The answer is the same as for a number nobody holds", sameJson(accepted, await updateAccountProfile(prisma, thief.id, { ...details, phone: await freePhone() }, ON)));
  check("Saving again without a change keeps it waiting", (await updateAccountProfile(prisma, owner.id, { ...details, phone: typedByOther }, ON)).ok && (await reload(owner)).pendingPhone === typedByOther);
  await confirm(owner, typedByOther);
  check("Confirmed there, it moves too", (await reload(owner)).phone === typedByOther && (await reload(holder)).phone === null);
  await updateAccountProfile(prisma, owner.id, { ...details, phone: await freePhone() }, ON);
  check("Changing the phone clears the confirmation", (await reload(owner)).phoneConfirmedAt === null);

  // Two accounts waiting for one number.
  const wanted = await freePhone();
  const keeper = await signUp("two-holder", wanted);
  const one = await signUp("two-one", wanted);
  const two = await signUp("two-two", wanted);
  check("Two accounts can wait for one number", one.pendingPhone === wanted && two.pendingPhone === wanted);
  const won = await confirm(two, wanted);
  const lost = await confirmAccountPhone(prisma, { userId: one.id, code: inbox.get(wanted)! }, ON);
  check("The first to confirm gets it; the other stops waiting and is told", won.ok && (await reload(two)).phone === wanted && (await reload(one)).pendingPhone === null && !lost.ok && (await notices(one.id, "PHONE_REMOVED")).length === 1 && (await reload(keeper)).phone === null);

  // At the same moment: each has a right code of their own, made one after the other, so only the last is live.
  const raced = await freePhone();
  const [a, b] = [await signUp("race-a", raced), await signUp("race-b", raced)];
  await sendTo(a, raced);
  const codeA = inbox.get(raced)!;
  await sendTo(b, raced);
  const answers = await Promise.all([confirmAccountPhone(prisma, { userId: a.id, code: codeA }, ON), confirmAccountPhone(prisma, { userId: b.id, code: inbox.get(raced)! }, ON)]);
  const held = await prisma.user.count({ where: { phone: raced, phoneConfirmedAt: { not: null } } });
  check("Both at once: one gets it, never both", answers.filter((result) => result.ok).length === 1 && held === 1);

  const branch = await makeBranch("copy");
  const onRecord = await freePhone();
  const kid = await makeStudent(branch.id, "no-login", { phone: onRecord });
  await prisma.user.update({ where: { id: kid.user.id }, data: { phone: onRecord } });
  const busy = await signUp("busy", onRecord);
  await makeStudentOf(busy, branch.id);
  const busyConfirm = await confirm(busy, onRecord);
  const copy = await prisma.studentProfile.findUniqueOrThrow({ where: { id: kid.profile.id } });
  check(
    "A person with no login gives the number up when it links nobody, and the branch keeps its own copy",
    busyConfirm.ok && !busyConfirm.linked && (await reload(busy)).phone === onRecord && (await reload(kid.user)).phone === null && (await reload(kid.user)).authId === null && copy.phone === onRecord && copy.userId === kid.user.id,
  );
}

/** Gives an account a record of its own, so it is somebody already and links to nobody. */
async function makeStudentOf(user: User, centerId: string) {
  codes += 1;
  await prisma.studentProfile.create({ data: scopedData(centerId, { userId: user.id, studentCode: `GO2-${codes}`, firstName: "Busy", lastName: "Person" }) });
}

// ── 5. Only a confirmed phone links ─────────────────────────────────────────

async function links() {
  console.log("\n5. Only a confirmed phone links");
  const branch = await makeBranch("links");
  const number = await freePhone();
  const kid = await makeStudent(branch.id, "to-link", { phone: number });
  const before = await signUp("off", number, OFF, "STUDENT");
  // GO3 (approved OLD -> NEW 1): "links by its phone as before" -> it is asked.
  const askedOff = await openPhoneQuestions(prisma, before.id, OFF);
  check("With verification off, a sign-up by its phone links nobody and is asked at once", before.id !== kid.user.id && (await reload(kid.user)).authId === null && sameJson(askedOff.map((item) => item.recordId), [kid.profile.id]));

  const signedUp = await signUp("on", number, ON, "STUDENT");
  check("With it on, the same sign-up links nothing", signedUp.id !== kid.user.id && (await reload(kid.user)).authId === null && signedUp.phoneConfirmedAt === null);
  check("…and asks nothing either", (await openPhoneQuestions(prisma, signedUp.id, ON)).length === 0);
  // GO3 (approved OLD -> NEW 1): "Confirming it does" -> confirming asks, and only That's me links.
  const confirmed = await confirm(signedUp, number);
  const askedOn = await openPhoneQuestions(prisma, signedUp.id, ON);
  check("Confirming it asks, and links nothing by itself", confirmed.ok && !confirmed.linked && confirmed.userId === signedUp.id && sameJson(askedOn.map((item) => item.recordId), [kid.profile.id]) && (await prisma.studentProfile.count({ where: { userId: signedUp.id } })) === 0);
  const yes = await answerThatsMe(prisma, { userId: signedUp.id, recordId: kid.profile.id }, ON);
  const [person, record] = [await reload(signedUp), await prisma.studentProfile.findUniqueOrThrow({ where: { id: kid.profile.id } })];
  check(
    "That's me does: the branch's record is hers now, and she has her own login, email and confirmed phone",
    yes.ok && record.userId === signedUp.id && person.authId === signedUp.authId && person.phone === number && person.phoneConfirmedAt !== null && person.email === signedUp.email,
  );
  const linkAudit = await prisma.auditLog.findFirst({ where: { action: "person.phone.yes", entityId: kid.profile.id } });
  check("…audited with ids only, and not on the branch's own trail", linkAudit !== null && linkAudit.centerId === null && forbiddenAuditKey(linkAudit.after) === null && !JSON.stringify(linkAudit).includes(number.slice(3)));

  const switchOff = await freePhone();
  const kept = await makeStudent(branch.id, "switch-off", { phone: switchOff });
  const unlinked = await signUp("switch-off-login", switchOff, ON, "STUDENT");
  await sendTo(unlinked, switchOff);
  const noLink = await confirmAccountPhone(prisma, { userId: unlinked.id, code: inbox.get(switchOff)! }, { ...ON, SIGNUP_PHONE_AUTOLINK: "false" });
  check("With SIGNUP_PHONE_AUTOLINK=false a confirmed phone links nobody", noLink.ok && !noLink.linked && (await reload(kept.user)).authId === null);

  // UI2's rule stands: a contact on one branch's record never opens a person another branch holds too.
  const shared = await freePhone();
  const twoBranches = await makeStudent(branch.id, "two-branches", { phone: shared });
  const second = await makeBranch("second");
  await makeStudentOf(twoBranches.user, second.id);
  const attacker = await signUp("two-branches-login", shared, ON, "STUDENT");
  const attack = await confirm(attacker, shared);
  check("UI2 stands: a number on one branch's record never opens a person two branches hold", attack.ok && !attack.linked && (await reload(twoBranches.user)).authId === null);

  // A parent and their child.
  const parentPhone = await freePhone();
  const child = await makeStudent(branch.id, "child", { parentPhone });
  const parent = await signUp("parent", parentPhone);
  check("An unconfirmed parent phone gives no child at sign-up", (await childrenOf(parent.id)).length === 0);
  const saved = await prisma.$transaction((tx) => linkParentsOfProfile(tx, { centerId: branch.id, studentProfileId: child.profile.id, actorUserId: null }, ON));
  check("…nor when the branch saves the student", saved.linked.length === 0 && (await childrenOf(parent.id)).length === 0);
  await confirm(parent, parentPhone);
  check("Confirming it links the child", sameJson(await childrenOf(parent.id), [{ studentUserId: child.user.id }]));
  const later = await makeStudent(branch.id, "child-later", { parentPhone });
  await prisma.$transaction((tx) => linkParentsOfProfile(tx, { centerId: branch.id, studentProfileId: later.profile.id, actorUserId: null }, ON));
  check("…and a child the branch adds later", (await childrenOf(parent.id)).length === 2);

  const invite = body("lib/db/workspace-students.ts", "inviteIfMatched");
  check("A workspace's invitation asks for a confirmed phone too", /\$\{anyPhone\}::boolean OR u\."phoneConfirmedAt" IS NOT NULL/.test(invite) && /const anyPhone = !phoneVerificationOn\(\)/.test(invite));
}

// ── 6. Sign-in by phone, and "Forgot password?" ─────────────────────────────

/** Supabase, faked: what it was asked to do. */
function fakePort() {
  const did = { links: [] as string[], passwords: [] as string[] };
  let weak = false;
  const port: PasswordResetPort = {
    async sendResetLink(address) {
      did.links.push(address);
      return true;
    },
    async setPasswordOf(authId) {
      if (weak) return { ok: false, code: "weakPassword" };
      did.passwords.push(authId);
      return { ok: true };
    },
  };
  return { port, did, refusePassword: (value: boolean) => (weak = value) };
}

async function signInAndReset() {
  console.log("\n6. Sign-in by phone, and \"Forgot password?\"");
  const number = await freePhone();
  const user = await signUp("reset", number);
  check("An unconfirmed phone signs nobody in", (await accountByConfirmedPhone(prisma, number, ON)) === null);
  await confirm(user, number);
  check("A confirmed one finds its account; with verification off it does not", (await accountByConfirmedPhone(prisma, number, ON))?.id === user.id && (await accountByConfirmedPhone(prisma, number, OFF)) === null);

  const { port, did, refusePassword } = fakePort();
  const now = new Date();
  const setDay = (days: number | null) => prisma.user.update({ where: { id: user.id }, data: { lastUsedOn: days === null ? null : new Date(utcDay(now).getTime() - days * DAY) } });
  const ask = async (value: string, kind: "phone" | "email" = "phone", env: Record<string, string> = ON) => {
    // The waits are 3c's.
    await prisma.phoneCodeState.deleteMany({ where: { phone: value } });
    const request = await requestPasswordReset(prisma, port, { contact: { kind, value }, locale: "en", ip: newIp() }, env, { sender: phone });
    if (request.ok) inbox.delete(value);
    return { request, answer: request.ok ? await request.send() : null };
  };
  const reset = (typed: string, env: Record<string, string> = ON, to = number) => resetPasswordByCode(prisma, port, { phone: to, code: typed, password: "Abcdefg1", ip: newIp() }, env, now);
  const clearLimits = async () => {
    await forgetWaits(prisma, [number, user.id]);
    await prisma.rateLimitBucket.deleteMany({ where: { OR: [{ key: { endsWith: number } }, { key: { endsWith: user.id } }] } });
  };

  check(`The rule: ${PASSWORD_RESET_PHONE_ONLY_DAYS} days`, PASSWORD_RESET_PHONE_ONLY_DAYS === 60);
  await setDay(59);
  await ask(number);
  const at59 = await reset(inbox.get(number)!);
  check("By code, last used 59 days ago: the code is enough", at59.ok && at59.status === "done" && did.passwords.length === 1 && did.passwords[0] === user.authId && did.links.length === 0);
  const after = await reload(user);
  check("…every session ends, the person is told, and it is audited with ids only", after.sessionCutoffAt !== null && after.sessionCutoffKeepId === null && (await notices(user.id, "PASSWORD_RESET")).length === 1 && sameJson((await prisma.auditLog.findFirst({ where: { action: "account.password.reset", entityId: user.id } }))?.after, { via: "phone" }));
  check("…and the same code does nothing a second time", !(await reset(inbox.get(number)!)).ok && did.passwords.length === 1);
  await clearLimits();

  await setDay(61);
  await ask(number);
  const at61 = await reset(inbox.get(number)!);
  check("At 61 days the code alone changes nothing: a link goes to the account's email too", at61.ok && at61.status === "emailToo" && did.passwords.length === 1 && sameJson(did.links, [user.email]));
  check("…and the answer never holds the address", !JSON.stringify(at61).includes("@"));
  await clearLimits();
  await setDay(null);
  await ask(number);
  const unknown = await reset(inbox.get(number)!);
  check("A last visit nobody knows counts as not used", unknown.ok && unknown.status === "emailToo" && did.passwords.length === 1);
  await clearLimits();
  await setDay(61);
  const noEmail = { ...ON, REQUIRE_EMAIL_CONFIRMATION: "false" };
  await ask(number, "phone", noEmail);
  const refused = await reset(inbox.get(number)!, noEmail);
  check("Where email does not work yet it is refused: ask KayEdu", !refused.ok && refused.error === "resetAskKayEdu" && did.passwords.length === 1 && did.links.length === 2);
  await clearLimits();
  check("60 days is still enough", phoneAloneIsEnough({ isPlatformAdmin: false, lastUsedOn: new Date(utcDay(now).getTime() - 60 * DAY) }, now) && !phoneAloneIsEnough({ isPlatformAdmin: false, lastUsedOn: new Date(utcDay(now).getTime() - 61 * DAY) }, now));

  await setDay(0);
  await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: true } });
  await ask(number);
  const admin = await reset(inbox.get(number)!);
  await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: false } });
  check("A KayEdu admin's account needs the email too, even used today", admin.ok && admin.status === "emailToo" && did.passwords.length === 1);
  await clearLimits();

  await setDay(61);
  const asked = await ask(number);
  await reset(other(inbox.get(number)!));
  check("Asking for a reset, or a wrong code, never counts as use", asked.request.ok && (await reload(user)).lastUsedOn?.getTime() === utcDay(now).getTime() - 61 * DAY);
  await saveAccountDay(prisma, await reload(user), now);
  const firstVisit = (await reload(user)).updatedAt;
  await saveAccountDay(prisma, await reload(user), now);
  check("A signed-in visit does, once a day", (await reload(user)).lastUsedOn?.getTime() === utcDay(now).getTime() && (await reload(user)).updatedAt.getTime() === firstVisit.getTime());
  await clearLimits();

  // The same answer, whether the account exists or not.
  const nobody = await freePhone();
  const squatted = await freePhone();
  await signUp("reset-unconfirmed", squatted);
  const [real, none, typedOnly] = [await ask(number), await ask(nobody), await ask(squatted)];
  check("The answer is the same for an account, for none, and for an unconfirmed number", sameJson(real.answer, {}) && sameJson(none.answer, {}) && sameJson(typedOnly.answer, {}) && real.request.ok && none.request.ok && typedOnly.request.ok);
  check("…and only the real one gets a code", inbox.has(number) && !inbox.has(nobody) && !inbox.has(squatted) && (await prisma.phoneCode.count({ where: { phone: { in: [nobody, squatted] } } })) === 0);
  check("A wrong code and a number nobody has give the same answer", sameJson(await reset(other(inbox.get(number)!)), await reset("123456", ON, nobody)));

  refusePassword(true);
  const weak = await reset(inbox.get(number)!);
  refusePassword(false);
  const again = await reset(inbox.get(number)!);
  check("A password that is too easy does not cost the code", !weak.ok && weak.fieldErrors?.password === "weakPassword" && again.ok && again.status === "done");
  await clearLimits();
  await prisma.user.update({ where: { id: user.id }, data: { bannedAt: now, bannedReason: "gate", bannedBy: randomUUID() } });
  await ask(number);
  check("A suspended account is sent no code, with the same answer", !inbox.has(number));
  await prisma.user.update({ where: { id: user.id }, data: { bannedAt: null, bannedReason: null, bannedBy: null } });
  await clearLimits();

  const linksBefore = did.links.length;
  const byEmail = await ask(email("whoever"), "email");
  check("By email, Supabase alone is asked, for any address, and the answer says nothing", byEmail.request.ok && sameJson(byEmail.answer, {}) && did.links.length === linksBefore + 1);
  check("Each way is refused where it does not work", !(await ask(email("x"), "email", noEmail)).request.ok && !(await ask(number, "phone", OFF)).request.ok);
  const demo = { ...VERCEL, PHONE_CODE_ON_SCREEN: "yes", ALLOW_AUTO_CONFIRM_DEMO: "yes" };
  const onVercel = await requestPasswordReset(prisma, port, { contact: { kind: "phone", value: number }, locale: "en", ip: newIp() }, demo);
  check("Test mode on Vercel never makes a reset code", !onVercel.ok && onVercel.error === "resetOff" && !(await resetPasswordByCode(prisma, port, { phone: number, code: "123456", password: "Abcdefg1", ip: newIp() }, demo)).ok);
  const onDev = await requestPasswordReset(prisma, port, { contact: { kind: "phone", value: number }, locale: "en", ip: newIp() }, { PHONE_CODE_ON_SCREEN: "yes" });
  check("…a developer's machine shows it", onDev.ok && /^\d{6}$/.test((await onDev.send()).onScreen ?? ""));
  await clearLimits();
  const tries: boolean[] = [];
  for (let index = 0; index <= LIMITS.resetPerPhone.default; index += 1) tries.push((await ask(nobody)).request.ok);
  await prisma.rateLimitBucket.deleteMany({ where: { key: { endsWith: nobody } } });
  check("Asking is limited per phone, account or not", tries.filter(Boolean).length <= LIMITS.resetPerPhone.default && tries.at(-1) === false);

  // The emailed link: its visit, once, for an hour.
  const seconds = Math.floor(now.getTime() / 1000);
  const claims = (amr: { method: string; timestamp: number }[], sessionId = randomUUID()) => 
    readSessionClaims(`h.${Buffer.from(JSON.stringify({ sub: user.authId, session_id: sessionId, amr })).toString("base64url")}.s`);
  const opened = claims([{ method: "recovery", timestamp: seconds - 60 }]);
  const fresh = await reload(user);
  check("A visit the link opened may choose a password; an ordinary sign-in may not", resetVisitOpen(fresh, opened, now) && !resetVisitOpen(fresh, claims([{ method: "password", timestamp: seconds - 60 }]), now));
  check("…for an hour", PASSWORD_RESET_VISIT_MINUTES === 60 && !resetVisitOpen(fresh, claims([{ method: "recovery", timestamp: seconds - 3601 }]), now));
  const linkPort = { setPassword: async () => ({ ok: true }) as const };
  const byLink = await resetPasswordByLink(prisma, linkPort, { user: fresh, claims: opened }, { password: "Abcdefg1" }, now);
  const closed = await reload(user);
  check("…and once: every other session ends, this one stays", byLink.ok && closed.sessionCutoffKeepId === opened.sessionId && !(await resetPasswordByLink(prisma, linkPort, { user: closed, claims: opened }, { password: "Abcdefg2" }, now)).ok);
  await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
  await recordPasswordReset(prisma, { userId: user.id, via: "email", keepSessionId: null });
  check("A reset also ends a temporary password's forced change", !(await reload(user)).mustChangePassword);
}

// ── 7. "Release this number" ────────────────────────────────────────────────

async function release() {
  console.log("\n7. Release this number");
  const branch = await makeBranch("release");
  const admin = await prisma.user.create({ data: { firstName: "Gate", lastName: "Admin", locale: "en", email: email("admin"), isPlatformAdmin: true, authId: randomUUID() } });
  authIds.add(admin.authId!);
  const number = await freePhone();
  const old = await signUp("old-owner", number);
  await confirm(old, number);
  // A teacher at the branch: a student account could not be a parent (F3).
  await prisma.membership.create({ data: scopedData(branch.id, { userId: old.id, role: "TEACHER", firstName: "Old", lastName: "Owner", phone: number, joinedAt: new Date() }) });
  // The old owner's number is written on three records before the release: a student's, a parent's, a teacher's.
  const oldRecord = await makeStudent(branch.id, "old-record", { phone: number });
  const oldChild = await makeStudent(branch.id, "old-child", { parentPhone: number });
  await prisma.$transaction((tx) => linkParentsOfProfile(tx, { centerId: branch.id, studentProfileId: oldChild.profile.id, actorUserId: null }, ON));
  const before = await reload(old);

  const input = { userId: old.id, reason: "The number has a new owner" };
  check("KayEdu admins only", sameJson(await releasePhone(prisma, { ...input, actorUserId: before.id }), { ok: false, error: "forbidden" }) && sameJson(await releasePhone(prisma, { ...input, actorUserId: null }), { ok: false, error: "forbidden" }));
  check("A reason is needed, and never on your own account", sameJson(await releasePhone(prisma, { ...input, reason: "  ", actorUserId: admin.id }), { ok: false, error: "reasonRequired" }) && sameJson(await releasePhone(prisma, { ...input, userId: admin.id, actorUserId: admin.id }), { ok: false, error: "self" }));
  const released = await releasePhone(prisma, { ...input, actorUserId: admin.id });
  const after = await reload(old);
  const rest = (row: typeof after) => ({ ...row, phone: null, phoneConfirmedAt: null, updatedAt: null });
  check("The old account keeps everything but the phone, and is told", released.ok && after.phone === null && after.phoneConfirmedAt === null && sameJson(rest(after), rest(before)) && (await notices(old.id, "PHONE_REMOVED")).length === 1);
  check("…its records and children too", (await prisma.membership.count({ where: { userId: old.id, phone: number } })) === 1 && sameJson(await childrenOf(old.id), [{ studentUserId: oldChild.user.id }]));
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "platform.user.phone.release", entityId: old.id } });
  const row = await prisma.phoneRelease.findFirstOrThrow({ where: { userId: old.id } });
  check("The reason is on the record, never in the audit row", row.reason === input.reason && row.releasedBy === admin.id && !JSON.stringify(audit).includes("new owner") && !JSON.stringify(audit).includes(number.slice(3)));
  check("…which is kept 5 years", isClassifiedAuditAction("platform.user.phone.release") && auditRetentionTier("platform.user.phone.release") === "FIVE_YEARS");

  const newOwner = await signUp("new-owner", number);
  check("The new owner signs up with it", newOwner.phone === number && newOwner.id !== old.id);
  const confirmed = await confirm(newOwner, number);
  const hers = await reload(newOwner);
  check("…and gets her own new, empty account", confirmed.ok && !confirmed.linked && confirmed.userId === newOwner.id && hers.phoneConfirmedAt !== null && (await prisma.studentProfile.count({ where: { userId: newOwner.id } })) === 0 && (await prisma.membership.count({ where: { userId: newOwner.id } })) === 0);
  check("…no old record and no old child", (await reload(oldRecord.user)).authId === null && (await childrenOf(newOwner.id)).length === 0);
  const link = () => prisma.$transaction((tx) => linkParentsOfProfile(tx, { centerId: branch.id, studentProfileId: oldChild.profile.id, actorUserId: null }, ON));
  await prisma.studentProfile.update({ where: { id: oldChild.profile.id }, data: { parentPhone: number, firstName: "Same" } });
  check("Saving the student again with the same parent phone still links nobody", (await link()).linked.length === 0);
  await prisma.studentProfile.update({ where: { id: oldChild.profile.id }, data: { parentPhone: null } });
  await prisma.studentProfile.update({ where: { id: oldChild.profile.id }, data: { parentPhone: number } });
  const written = await link();
  check("Once the branch writes it again, it links the new owner", written.linked.length === 1 && sameJson(await childrenOf(newOwner.id), [{ studentUserId: oldChild.user.id }]));

  // A record from before GO2 has no date: it counts as written before.
  const undated = await freePhone();
  const undatedOwner = await signUp("undated-owner", undated);
  await confirm(undatedOwner, undated);
  const undatedChild = await makeStudent(branch.id, "undated-child", { parentPhone: undated });
  await releasePhone(prisma, { userId: undatedOwner.id, actorUserId: admin.id, reason: "x" });
  const forged = new Date(Date.now() + DAY);
  await prisma.studentProfile.update({ where: { id: undatedChild.profile.id }, data: { parentPhoneWrittenAt: forged } });
  const stamped = (await prisma.studentProfile.findUniqueOrThrow({ where: { id: undatedChild.profile.id } })).parentPhoneWrittenAt;
  check("The database dates the numbers itself: no writer can move the date", stamped !== null && stamped.getTime() < Date.now() && stamped.getTime() !== forged.getTime());
  check("A second release finds nothing to release", sameJson(await releasePhone(prisma, { ...input, actorUserId: admin.id }), { ok: false, error: "noPhone" }));
}

// ── 8. Source: what the database cannot show ────────────────────────────────

function source() {
  console.log("\n8. The screens and actions");
  const auth = "app/[locale]/(auth)/actions.ts";
  const signIn = body(auth, "signInAction");
  const at = (text: string, part: string | RegExp) => (typeof part === "string" ? text.indexOf(part) : text.search(part));
  check(
    "Sign-in: the limits (per phone, email and address), then the bot check, then the account, then the password",
    [/checkRateLimits\(/, /checkTurnstile\(/, /accountByConfirmedPhone\(/, /signInWithPassword\(/].every((part, index, all) => at(signIn, part) > 0 && (index === 0 || at(signIn, all[index - 1]) < at(signIn, part))) &&
      /signInPerPhone/.test(signIn) && /signInPerEmail/.test(signIn) && /signInPerIp/.test(signIn),
  );
  check("…a phone nobody confirmed costs the same password check, and one error covers phone, email and password", /accountByConfirmedPhone\(prisma, phone\)\)\?\.email \?\? NO_SUCH_LOGIN/.test(signIn) && /if \(error \|\| !data\.user\) return wrong;/.test(signIn));
  check("…and Cloudflare being down never stops a sign-in", /"sign_in"\)\) === "failed"/.test(signIn));
  const signUpBody = body(auth, "signUpAction");
  check("Sign-up asks the bot check before it looks a phone up, and waits when Cloudflare is down", at(signUpBody, "checkTurnstile(") > 0 && at(signUpBody, "checkTurnstile(") < at(signUpBody, "phoneHeldByAccount(") && /bot !== "ok"/.test(signUpBody));

  const resetActions = code("app/[locale]/(auth)/reset-actions.ts");
  const request = body("app/[locale]/(auth)/reset-actions.ts", "requestResetAction");
  check("Reset asks the bot check first, answers an email after a fixed time and looks a phone up after the answer", at(request, "checkTurnstile(") < at(request, "requestPasswordReset(") && /setTimeout\(resolve, EMAIL_ANSWER_MS\)/.test(request) && /after\(\(\) => request\.send\(\)/.test(request));
  check("…and a code reaches that page only on a developer's machine", (resetActions.match(/onScreen/g) ?? []).length === 2 && /if \(isDeveloperMachine\(\)\) \{[\s\S]{0,200}onScreen: sent\.onScreen/.test(request));
  const phoneActions = code("app/[locale]/(auth)/phone-actions.ts");
  const sendAction = body("app/[locale]/(auth)/phone-actions.ts", "sendPhoneCodeAction");
  check(
    "FIX2: every request for a code passes the robot check first, \"Send a new code\" too; when Cloudflare is down nothing is sent",
    at(sendAction, "checkTurnstile(") > 0 && at(sendAction, "checkTurnstile(") < at(sendAction, "sendPhoneCode(") && /"phone_code"\);\s*if \(bot !== "ok"\) return/.test(sendAction) && /"reset"\);\s*if \(bot !== "ok"\) return/.test(request) &&
      /<TurnstileField siteKey=\{turnstileKey\} action="phone_code"/.test(code("app/[locale]/(auth)/confirm-phone/confirm-phone-form.tsx")),
  );
  check("…and both count the browser too", /keepBrowserId\(\)/.test(sendAction) && /browser: kind === "phone" \? await keepBrowserId\(\)/.test(request));
  check("Confirming takes the number from the signed-in account, never from the form", !/formData\.get\(|parsed\.data\.phone/.test(phoneActions) && /phoneToConfirm\(user\)/.test(phoneActions) && !/phone/.test(code("lib/validation/phone-code.ts").split("sendPhoneCodeSchema =")[1].split(";")[0]));
  const release = body("app/[locale]/(admin)/admin/users/actions.ts", "releasePhoneAction");
  check("Releasing a number starts with requirePlatformAdmin()", /\{\s*const admin = await requirePlatformAdmin\(\);/.test(release));

  const app = [...files("app"), ...files("lib"), ...files("components")];
  const using = (pattern: RegExp) => app.filter((path) => pattern.test(code(path))).sort();
  check("One module reads the WhatsApp keys, and one prints a code", sameJson(using(/graph\.facebook\.com/), ["lib/phone-code/meta.ts"]) && sameJson(using(/message\.code\}/), ["lib/phone-code/console.ts"]), using(/message\.code\}/).join());
  check(
    "Test mode lives in one sender and one component; everything else only passes `onScreen` on",
    sameJson(using(/onScreen: message\.code/), ["lib/phone-code/screen.ts"]) &&
      sameJson(using(/function TestCodeBox/), ["components/auth/test-code-box.tsx"]) &&
      sameJson(using(/<TestCodeBox/), ["app/[locale]/(auth)/confirm-phone/confirm-phone-form.tsx", "app/[locale]/(auth)/forgot-password/forgot-password-form.tsx"]),
  );
  const codesSource = code("lib/db/phone-codes.ts");
  check(
    "FIX2: one place sends a code, and it asks the gate first",
    sameJson(using(/sender\.send\(/), ["lib/db/phone-codes.ts"]) && at(codesSource, "askForCode(db") > 0 && at(codesSource, "askForCode(db") < at(codesSource, "sender.send(") && at(codesSource, "takeTurn(db") < at(codesSource, "sender.send("),
    using(/sender\.send\(/).join(),
  );
  check("…the browser's cookie is HttpOnly, signed and read by the code pages only", /httpOnly: true/.test(code("lib/auth/browser-cookie.ts")) && sameJson(using(/auth\/browser-cookie"/), ["app/[locale]/(auth)/confirm-phone/page.tsx", "app/[locale]/(auth)/phone-actions.ts", "app/[locale]/(auth)/reset-actions.ts"]));
  const family = body("app/[locale]/account/family-actions.ts", "myChildAction");
  const recordAnswers = code("app/[locale]/(auth)/phone-record-actions.ts");
  const resend = body(auth, "resendConfirmationAction");
  check(
    "FIX2: sign-up, sign-in, both resets, resending an email and linking by phone each have a limit for the person and for the network",
    /signUpPerEmail/.test(signUpBody) && /signUpPerIp/.test(signUpBody) && /resendPerEmail/.test(resend) && /resendPerIp/.test(resend) &&
      ["resetPerIp", "resetPerEmail"].every((name) => code("lib/auth/password-reset.ts").includes(name)) && ["resetPerIp", "resetPerPhone"].every((name) => code("lib/db/phone-code-gate.ts").includes(name)) &&
      [family, recordAnswers].every((text) => /phoneAnswerPerUser/.test(text) && /phoneAnswerPerIp/.test(text)) && (recordAnswers.match(/await allowed\(user\.id\)/g) ?? []).length === (recordAnswers.match(/export async function/g) ?? []).length,
  );
  check("The password setter for a signed-out person has one caller", sameJson(using(/setPasswordAfterCode/), ["app/[locale]/(auth)/reset-actions.ts", "lib/supabase/reset-auth.ts"]));
  check("The day is saved in one place, for a signed-in visit", sameJson(using(/saveAccountDay\(/), ["lib/auth/session.ts", "lib/db/account.ts"]));
  const noPhoneLogs = ["lib/db/phone-codes.ts", "lib/db/account-link.ts", "lib/auth/password-reset.ts", "lib/phone-code/meta.ts", "app/[locale]/(auth)/reset-actions.ts", "app/[locale]/(auth)/phone-actions.ts"].every(
    (path) => !/console\.\w+\([^)]*(?:phone\b|\.code\b|email|token|TOKEN)/i.test(code(path).replace(/whatsapp code not sent: http=\$\{response\.status\} code=\$\{errorCode[^`]*`/g, "`")),
  );
  check("Nothing here logs a phone, a code, an email or a key", noPhoneLogs);
  const login = code("app/[locale]/(auth)/login/page.tsx") + code("app/[locale]/(auth)/login/login-form.tsx");
  check("Sign-in shows \"Forgot password?\" only where a way works, and otherwise says whom to ask", /resetWays\(\)/.test(login) && /canReset/.test(login) && /forgotAsk/.test(login));

  // The box shows the message as WhatsApp will: the words of docs/14, in both languages.
  const guide = read("docs/14-whatsapp-setup.md").replace(/\*\*/g, "");
  for (const locale of ["en", "ar"] as const) {
    const words = (JSON.parse(read(`messages/${locale}.json`)) as { PhoneCode: { message: Record<string, string> } }).PhoneCode.message;
    const lines = [words.body.replace("<code></code>", "482913"), words.security, words.expires.replace("{minutes}", String(PHONE_CODE.minutes))];
    check(`The message on the screen is docs/14's, word for word (${locale})`, lines.every((line) => guide.includes(line)), lines.filter((line) => !guide.includes(line)).join(" | "));
  }
  check("docs/14 says how to remove test mode, file by file", ["lib/phone-code/screen.ts", "components/auth/test-code-box.tsx", "PHONE_CODE_ON_SCREEN"].every((part) => guide.includes(part)));
  const migration = readdirSync(join(ROOT, "prisma/migrations")).find((name) => name.endsWith("_go2_phone_verification"))!;
  const sql = read(`prisma/migrations/${migration}/migration.sql`).replace(/--.*$/gm, "");
  check("The migration only adds, with RLS on its three tables", !/DROP (TABLE|COLUMN|INDEX|TYPE)/i.test(sql) && ["PhoneCode", "PhoneCodeDay", "PhoneRelease"].every((table) => sql.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`)));
  const fix2 = read(`prisma/migrations/${readdirSync(join(ROOT, "prisma/migrations")).find((name) => name.endsWith("_fix2_code_limits"))!}/migration.sql`).replace(/--.*$/gm, "");
  check("…and so does FIX2's", !/DROP (TABLE|COLUMN|INDEX|TYPE)/i.test(fix2) && ["PhoneCodeRefusal", "PhoneCodeState", "PhoneCodePause"].every((table) => fix2.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`)));
}

async function main() {
  await cleanup();
  await switchboard();
  await senders();
  await theCode();
  await codeLimits({ prisma, check, env: ON, freePhone, newIp, signUp });
  await ownership();
  await links();
  await signInAndReset();
  await release();
  source();
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    await restoreCodeDay();
    await prisma.$disconnect();
    if (failures > 0) {
      console.error(`\n${failures} phone verification check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll phone verification checks passed.");
  });
