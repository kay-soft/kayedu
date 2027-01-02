import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";

import { ACCOUNT_TABS, OFFER_TABS, accountTabLabel, accountTabPath, openAccountTab } from "../../lib/account-tabs.ts";
import { accountOffersFor } from "../../lib/db/account-tabs.ts";
import { createAttendance } from "../../lib/db/attendance.ts";
import { copyBranchSetup } from "../../lib/db/branches.ts";
import { createPaymentMethod, ensureDefaultPaymentMethods, listActivePaymentMethods, movePaymentMethod, setPaymentMethodActive } from "../../lib/db/payment-methods.ts";
import { SCHEDULE_PAST_DAYS, earlierAsked, joinEarlier, scheduleDay, studentEarlierSessions, studentScheduleAt } from "../../lib/db/student-portal.ts";
import { studentSessionAt } from "../../lib/db/student-session.ts";
import { monthKey } from "../../lib/calendar.ts";
import { dateKey } from "../../lib/scheduling.ts";
import { hasFullscreenButton, hasFullscreenButtonOnHub } from "../../lib/ui/fullscreen.ts";
import { defaultPayoutMethodId } from "../../lib/validation/paid-with.ts";
import { schoolAt } from "./bug5-cases.ts";
import { withFamilyWorld, type Check, type FamilyWorld } from "./go3b-world.ts";
import { pageOutputs, type PageRequest } from "./page-output.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **UP1 — the small changes of the founder's list.** Which gate runs what:
 * `check:account` `smallChangeCases` (no database); `check:payment-methods`
 * `methodOrderCases`; `check:student-portal` `earlierSessionCases`; `check:parent`
 * `childEarlierCases`; `check:permissions` `accountOfferCases`. "Saved" is seen is
 * `up1-feedback-cases.ts`.
 */
const TZ = "Africa/Cairo";
const DAY = 86_400_000;
const code = (path: string) => readSource(join(process.cwd(), path)).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const dayOf = (offset: number) => new Date(`${dateKey(new Date(Date.now() + offset * DAY))}T00:00:00.000Z`);

// ── check:account ───────────────────────────────────────────────────────────

export function smallChangeCases(check: Check): void {
  console.log("\nUP1 — Account's two offers, and who has the full-screen button");
  const names = (offers: ("assistants" | "premium")[]) => ACCOUNT_TABS.map((tab) => accountTabLabel(tab, offers));
  check(
    "UP1: Assistant roles and Premium are named as an offer until the person has them, and only those two",
    sameJson(names(["assistants", "premium"]), ACCOUNT_TABS.map((tab) => (tab === "assistants" ? "joinAssistants" : tab === "premium" ? "joinPremium" : tab))) && sameJson(names([]), [...ACCOUNT_TABS]) && accountTabLabel("premium", ["assistants"]) === "premium",
  );
  check("UP1: …the address and what opens stay as they were", accountTabPath("assistants") === "/account?tab=assistants" && accountTabPath("premium", { section: "premium" }) === "/account?tab=premium#premium" && openAccountTab("joinPremium", ACCOUNT_TABS) === null);
  for (const locale of ["en", "ar"]) {
    const words = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).Account.tabs as Record<string, string>;
    const all = [...ACCOUNT_TABS, ...Object.values(OFFER_TABS)].map((key) => words[key]);
    check(`UP1: …both names are there in ${locale}, no two tabs alike`, all.every(Boolean) && new Set(all).size === all.length);
  }

  const on = ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER"];
  check("UP1: the full-screen button is the center's staff's and the teachers'", on.every(hasFullscreenButton));
  check("UP1: …and nobody else's: an assistant, a student, a parent, KayEdu's admin, or a role nobody knows", ["ASSISTANT", "STUDENT", "PARENT", "SUPER_ADMIN", "PLATFORM_ADMIN", "SUPPORT", "", "owner"].every((role) => !hasFullscreenButton(role)));
  check(
    "UP1: …on the hub too, by what the person has there",
    hasFullscreenButtonOnHub(["staff", "student"]) && hasFullscreenButtonOnHub(["rollup"]) && hasFullscreenButtonOnHub(["teacher", "parent"]) && !hasFullscreenButtonOnHub(["student", "parent"]) && !hasFullscreenButtonOnHub(["assistant"]) && !hasFullscreenButtonOnHub(["admin", "staff"]) && !hasFullscreenButtonOnHub([]),
  );
  const shells = ["components/shell/app-shell.tsx", "components/shell/hub-shell.tsx"].map(code);
  check("UP1: …and both shells ask that rule at their only button", shells.every((shell) => (shell.match(/<FullscreenToggle \/>/g) ?? []).length === 1 && /\{hasFullscreenButton(OnHub)?\([^{]*\) \? <FullscreenToggle \/> : null\}/.test(shell)));
}

// ── check:permissions ───────────────────────────────────────────────────────

export async function accountOfferCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP1 — Join as an assistant, Join as premium");
  await withFamilyWorld(prisma, "offers", async (w) => {
    const now = new Date();
    const at = (offset: number) => new Date(now.getTime() + offset * DAY);
    const [fresh, premium, later, ended, helper, teacher] = [await w.person("fresh"), await w.person("premium"), await w.person("later"), await w.person("ended"), await w.person("helper"), await w.person("teacher")];
    const give = (id: string, from: number, until: number) => prisma.user.update({ where: { id }, data: { premiumFrom: at(from), premiumUntil: at(until) } });
    await give(premium.id, -10, 10);
    await give(later.id, 5, 30);
    await give(ended.id, -30, -1);
    await give(teacher.id, -10, 10);
    const link = await prisma.teacherAssistant.create({ data: { teacherUserId: teacher.id, assistantUserId: helper.id, preset: "CO_TEACHER" } });
    const offers = async (id: string) => accountOffersFor(prisma, await prisma.user.findUniqueOrThrow({ where: { id } }), now);
    check("UP1: a new account is offered both", sameJson(await offers(fresh.id), ["assistants", "premium"]));
    check("UP1: whoever has premium, or has it from a later day, is not offered it; whoever's ended is again", sameJson(await offers(premium.id), ["assistants"]) && sameJson(await offers(later.id), ["assistants"]) && sameJson(await offers(ended.id), ["assistants", "premium"]));
    check("UP1: an assistant is not offered to be one", sameJson(await offers(helper.id), ["premium"]));
    const page = (userId: string): PageRequest => ({ file: "app/[locale]/account/page.tsx", userId });
    const [first, second] = pageOutputs([page(fresh.id), page(helper.id)]);
    check("UP1: …and the page hands the tabs exactly that", first.output.includes('"offers":["assistants","premium"]') && second.output.includes('"offers":["premium"]'), [...first.stopped, ...second.stopped].join());
    await prisma.teacherAssistant.update({ where: { id: link.id }, data: { revokedAt: now } });
    check("UP1: …an assistant who left is offered it again", sameJson(await offers(helper.id), ["assistants", "premium"]));
  });
}

// ── check:payment-methods ───────────────────────────────────────────────────

export async function methodOrderCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP1 — the branch's own order of payment methods");
  await withFamilyWorld(prisma, "methods", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    await ensureDefaultPaymentMethods(prisma, a.id);
    await ensureDefaultPaymentMethods(prisma, b.id);
    const names = async (centerId: string) => (await listActivePaymentMethods(prisma, centerId)).map((method) => method.name);
    const id = async (centerId: string, name: string) => (await prisma.centerPaymentMethod.findFirstOrThrow({ where: { centerId, name } })).id;
    const before = await names(b.id);
    check("UP1: a branch that moved nothing keeps the order it had: Cash first", sameJson(await names(a.id), ["Cash", "InstaPay", "Vodafone Cash"]));

    const up = await movePaymentMethod(prisma, a.id, await id(a.id, "InstaPay"), "up");
    const list = await listActivePaymentMethods(prisma, a.id);
    check("UP1: Move up puts a method one place higher", sameJson(up, { ok: true, from: 2, to: 1 }) && sameJson(list.map((method) => method.name), ["InstaPay", "Cash", "Vodafone Cash"]));
    check("UP1: …and every money form then starts on it, for it is the first", defaultPayoutMethodId(list.map((method) => ({ id: method.id, name: method.name }))) === list[0].id && defaultPayoutMethodId([]) === "");
    await movePaymentMethod(prisma, a.id, await id(a.id, "InstaPay"), "down");
    check("UP1: Move down puts it back", sameJson(await names(a.id), ["Cash", "InstaPay", "Vodafone Cash"]));
    const ends = [await movePaymentMethod(prisma, a.id, await id(a.id, "Cash"), "up"), await movePaymentMethod(prisma, a.id, await id(a.id, "Vodafone Cash"), "down")];
    check("UP1: the first does not go higher, nor the last lower", sameJson(ends, [{ ok: true, from: 1, to: 1 }, { ok: true, from: 3, to: 3 }]) && sameJson(await names(a.id), ["Cash", "InstaPay", "Vodafone Cash"]));

    await createPaymentMethod(prisma, a.id, "Card");
    check("UP1: a new method comes last", (await names(a.id)).at(-1) === "Card");
    await setPaymentMethodActive(prisma, a.id, await id(a.id, "InstaPay"), false);
    const offMove = await movePaymentMethod(prisma, a.id, await id(a.id, "InstaPay"), "up");
    await movePaymentMethod(prisma, a.id, await id(a.id, "Vodafone Cash"), "up");
    check("UP1: a method that is off is not moved, and the others step over it", !offMove.ok && sameJson(await names(a.id), ["Vodafone Cash", "Cash", "Card"]), JSON.stringify(offMove));

    const foreign = await movePaymentMethod(prisma, a.id, await id(b.id, "InstaPay"), "up");
    check("UP1: another branch's method is not found, and its order is untouched", sameJson(foreign, { ok: false, error: "notFound" }) && sameJson(await names(b.id), before));

    await prisma.$transaction((tx) => copyBranchSetup(tx, a.id, b.id, ["paymentMethods"]));
    check("UP1: a new branch that copies this one starts in the same order", sameJson(await names(b.id), ["Vodafone Cash", "Cash", "Card"]));

    await Promise.all(["Card", "Cash", "Card", "Vodafone Cash"].map(async (name) => movePaymentMethod(prisma, a.id, await id(a.id, name), "up")));
    const rows = await prisma.centerPaymentMethod.findMany({ where: { centerId: a.id }, select: { position: true } });
    check("UP1: moves at the same moment leave one order, each method in one place", new Set(rows.map((row) => row.position)).size === rows.length && (await names(a.id)).length === 3, JSON.stringify(rows));
  });

  const byName = ["lib/validation/paid-with.ts", "components/center/payment-method-selector.tsx", "app/[locale]/(center)/reception/fast/fast-name-form.tsx", "components/workbooks/workbook-dialogs.tsx"].filter((file) => !/methods\[0\]\?\./.test(code(file)) || /\.name === |=== CASH_METHOD_NAME/.test(code(file)));
  check("UP1: each form where money is recorded starts on the first of that list, never on a name", byName.length === 0, byName.join(", "));
}

// ── check:student-portal, check:parent ──────────────────────────────────────

const LISTED = SCHEDULE_PAST_DAYS;

/** A student with one session on each side of the last seven days, and three older ones in three months. */
async function pastWorld(prisma: PrismaClient, w: FamilyWorld, tag: string) {
  const s = await schoolAt(prisma, w, tag);
  await prisma.classGroup.updateMany({ where: { id: { in: [s.mine.id, s.theirs.id] } }, data: { startDate: dayOf(-200) } });
  const mona = await s.student("Mona");
  await s.enrol(mona, s.mine.id, dayOf(-190));
  const closed = (offset: number) => ({ status: "COMPLETED" as const, closedAt: new Date(dayOf(offset).getTime() + 20 * 3_600_000) });
  const attended = async (offset: number, more: Parameters<typeof s.session>[3] = {}, own = s.mine.id, teacherId = s.teacher.id) => {
    const session = await s.session(own, teacherId, offset, { ...closed(offset), ...more });
    await createAttendance(prisma, { centerId: s.at.id, sessionId: session.id, studentProfileId: mona.id, enrollmentId: null, isDropIn: own !== s.mine.id, recordedBy: s.owner.id }, { historicalBackfill: true, status: "PRESENT" });
    return session;
  };
  const [edge, before] = [await attended(-LISTED), await attended(-LISTED - 1)];
  const [old, older, oldest] = [await attended(-45), await attended(-80), await attended(-150)];
  const cancelled = await attended(-170);
  await prisma.session.update({ where: { id: cancelled.id }, data: { status: "CANCELLED" } });
  return { ...s, mona, edge, before, old, older, oldest, cancelled, attended };
}

export async function earlierSessionCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP1 — a student's schedule: the past 7 days, and Earlier sessions");
  const today = dayOf(0);
  check("UP1: what is asked: a month, or the one day of the date filter, or nothing", (() => {
    const month = earlierAsked({ earlier: monthKey(dayOf(-45)) }, today);
    const day = earlierAsked({ earlier: monthKey(today), date: dateKey(dayOf(-45)) }, today);
    return month.month !== null && monthKey(month.month) === monthKey(dayOf(-45)) && month.days?.start.getUTCDate() === 1 && day.month === null && sameJson(day.days, { start: dayOf(-45), end: dayOf(-45) }) && sameJson(earlierAsked({}, today), { month: null, days: null });
  })());
  check("UP1: …and an address made by hand asks nothing wrong", scheduleDay("2026-02-31") === null && scheduleDay("x") === null && scheduleDay("2026-02-28") !== null && sameJson(earlierAsked({ date: "2026-13-01" }, today), { month: null, days: null }));
  check("UP1: of several places, the nearest day on each side is the one offered", sameJson(joinEarlier([{ older: dayOf(-80), newer: null }, { older: dayOf(-45), newer: dayOf(-10) }, { older: null, newer: dayOf(-20) }]), { older: dayOf(-45), newer: dayOf(-20) }));

  await withFamilyWorld(prisma, "earlier", async (w) => {
    const s = await pastWorld(prisma, w, "earlier");
    const now = new Date();
    const listed = (await studentScheduleAt(prisma, s.at.id, s.mona.id, TZ, now)).started.map((entry) => entry.session.id);
    check("UP1: the schedule lists the past 7 days, the seventh in it and the eighth not", listed.includes(s.edge.id) && !listed.includes(s.before.id) && !listed.includes(s.old.id));

    const read = (days: { start: Date; end: Date } | null, record = s.mona.id) => studentEarlierSessions(prisma, s.at.id, record, TZ, now, days);
    const day = (offset: number) => ({ start: dayOf(offset), end: dayOf(offset) });
    const closedRead = await read(null);
    check("UP1: with the button closed the page learns only that there is one, and from which month", closedRead.entries.length === 0 && closedRead.newer === null && sameJson(closedRead.older, s.before.date));
    const middle = await read(day(-45));
    check("UP1: a month opens its own sessions, with the nearest one on each side", sameJson(middle.entries.map((entry) => entry.session.id), [s.old.id]) && sameJson([middle.older, middle.newer], [s.older.date, s.before.date]) && middle.entries[0].status === "PRESENT");
    const last = await read(day(-150));
    check("UP1: a cancelled session is never the next month offered", last.older === null && sameJson(last.entries.map((entry) => entry.session.id), [s.oldest.id]));
    const recent = await read({ start: dayOf(-60), end: dayOf(30) });
    check("UP1: a month that reaches into the last 7 days leaves those to the schedule, so nothing is there twice", sameJson(recent.entries.map((entry) => entry.session.id).sort(), [s.before.id, s.old.id].sort()) && recent.newer === null);
    const other = await s.student("Omar");
    check("UP1: another student's earlier sessions are never read", sameJson(await read({ start: dayOf(-190), end: dayOf(0) }, other.id), { entries: [], older: null, newer: null }));
    const kept = await studentSessionAt(prisma, s.at.id, s.oldest.id, { studentProfileId: s.mona.id, studentUserId: s.mona.userId }, now);
    check("UP1: an old session's own address still opens", kept !== null && "date" in kept && sameJson(kept.date, s.oldest.date));

    await prisma.user.update({ where: { id: s.mona.userId }, data: { authId: randomUUID() } });
    const page = (search: Record<string, string> = {}, locale: "en" | "ar" = "en"): PageRequest => ({ file: "app/[locale]/(student)/student/schedule/page.tsx", userId: s.mona.userId, locale, search });
    const month = monthKey(s.old.date);
    const [plain, open, arabic] = pageOutputs([page(), page({ earlier: month }), page({ earlier: month }, "ar")]);
    check("UP1: the page shows the button while it is closed, and no old session", plain.stopped.length === 0 && plain.output.includes("data-earlier-open") && !plain.output.includes(s.old.id) && !plain.output.includes(s.before.id) && plain.output.includes(s.edge.id), plain.stopped.join());
    check("UP1: …and with a month open, that month's sessions in both languages", [open, arabic].every((seen) => seen.stopped.length === 0 && seen.output.includes('"data-earlier":true') && seen.output.includes(s.old.id) && !seen.output.includes(s.oldest.id)), [...open.stopped, ...arabic.stopped].join());
  });
}

export async function childEarlierCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nUP1 — the same on the parent's page");
  await withFamilyWorld(prisma, "child-past", async (w) => {
    const s = await pastWorld(prisma, w, "child");
    const now = new Date();
    const theirs = await s.attended(-45, { startTime: "10:00", endTime: "11:00" }, s.theirs.id, s.colleague.id);
    const part = [s.teacher.id];
    const seen = await studentEarlierSessions(prisma, s.at.id, s.mona.id, TZ, now, { start: dayOf(-45), end: dayOf(-45) }, part);
    check("UP1: a parent who sees one teacher's part sees only that part of the earlier sessions", sameJson(seen.entries.map((entry) => entry.session.id), [s.old.id]));
    const none = await studentEarlierSessions(prisma, s.at.id, s.mona.id, TZ, now, null, [s.manager.id]);
    check("UP1: …and is offered no month that holds only another teacher's", none.older === null);

    const parent = await w.person("parent", { intent: "PARENT" });
    const joined = await w.accept(parent, await w.codeFrom(s.at, s.mona, s.owner));
    const page = (search: Record<string, string> = {}): PageRequest => ({ file: "app/[locale]/(parent)/parent/page.tsx", userId: parent.id, search });
    const [plain, open] = pageOutputs([page(), page({ earlier: monthKey(s.old.date) })]);
    check("UP1: the parent's page shows the same button, and no old session before it is pressed", joined.ok && plain.stopped.length === 0 && plain.output.includes("data-earlier-open") && !plain.output.includes(dateKey(s.old.date)), plain.stopped.join());
    check("UP1: …and a month's sessions after", open.stopped.length === 0 && open.output.includes('"data-earlier":true') && open.output.includes(monthKey(s.before.date)), open.stopped.join());
    check("UP1: both of this teacher's and the other's are there for a parent who sees the whole record", (await studentEarlierSessions(prisma, s.at.id, s.mona.id, TZ, now, { start: dayOf(-45), end: dayOf(-45) })).entries.some((entry) => entry.session.id === theirs.id));
  });
}
