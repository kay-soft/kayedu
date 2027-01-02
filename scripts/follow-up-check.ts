/**
 * Follow-up check — ADD3 (D-ADD3): whom to call today, and Contact on WhatsApp.
 *
 * Run with:  npm run check:follow-up
 *
 * A student who stops coming is lost, and nobody notices for weeks. This gate
 * builds students who stop, in every way that counts and in the ways that must
 * not, and reads the list; then it opens the Contact window through the app's
 * own Server Actions, writes every ready message in both languages, and reads
 * what the real pages send. The promises it guards: **a teacher at a branch and
 * their assistant never get a phone**, a message names nobody else and no money,
 * and the branch's notes stay with the branch.
 *
 * Writes only its own branches and people (`go3b-follow-up-check-*`) and removes
 * them. The clock is given (noon in Cairo, today) except where a page or an
 * action is really run: those have no clock to be given.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import type { AttendanceStatus, ContactResult, EnrollmentStatus, NotebookMark, Role } from "@prisma/client";
import { createTranslator } from "use-intl/core";

import { PRESET_PERMISSIONS } from "../lib/assistant-catalog.ts";
import { can, DEFAULT_ROLE_GRANTS, editableActionsFor, type Permission } from "../lib/auth/permissions.ts";
import { CONTACT_AUDIENCES, CONTACT_LOCALES, contactMessage, inBoth, type ContactFacts, type ContactLocale, type ContactWords } from "../lib/contact-messages.ts";
import { consecutiveAbsenceCount } from "../lib/db/attendance.ts";
import { followUpCount, followUpOf, followUpRows, type FollowUpScope } from "../lib/db/follow-up.ts";
import { cancelSession, rescheduleSession } from "../lib/db/sessions.ts";
import { contactCard, contactNumbers, listContacts, markContacted, recordsWithPhone, studentsToTell, type ContactPlace } from "../lib/db/student-contact.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { awayIsKnown, followUpStanding, matchesFollowUp, needsFollowUp, type FollowUpClass, type FollowUpInput } from "../lib/follow-up.ts";
import { FORMATS } from "../lib/i18n/formats.ts";
import { FOLLOW_UP } from "../lib/limits.ts";
import { formatPhone } from "../lib/phone.ts";
import { ROUTES, whatsAppMessageUrl } from "../lib/routes.ts";
import { CONFLICT_POLICY, addDays, dateKey, dayMarker, zonedClock, zonedDateTimeToUtc } from "../lib/scheduling.ts";
import { CONTACT_NOTE_MAX, normalizeContactNote, type ContactCardInput } from "../lib/validation/student-contact.ts";
import { schoolAt } from "./lib/bug5-cases.ts";
import { classAt, privateTeacher } from "./lib/bug8-cases.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { withFamilyWorld, type FamilyWorld } from "./lib/go3b-world.ts";
import { pageOutputs, type PageRequest } from "./lib/page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./lib/real-actions.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";
import { outOfClassesCases } from "./lib/up2-cases.ts";

const prisma = await gatePrisma();

const STEM = "follow-up-check";
const TZ = "Africa/Cairo";
const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const json = (value: unknown) => JSON.stringify(value);

const TODAY = zonedClock(new Date(), TZ).dayKey;
const day = (offset: number) => addDays(dayMarker(TODAY), offset);
/** A moment, `offset` days from today, on Cairo's clock. */
const at = (offset: number, hour = 12, minute = 0) => zonedDateTimeToUtc(dateKey(day(offset)), hour * 60 + minute, TZ);
const NOW = at(0);

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) return void console.log(`  PASS  ${name}`);
  failures += 1;
  console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

/** The app's own words, both languages: a gate that wrote its own would prove nothing. */
const MESSAGES = Object.fromEntries(CONTACT_LOCALES.map((locale) => [locale, JSON.parse(read(`messages/${locale}.json`))])) as Record<ContactLocale, Record<string, unknown>>;
const missing: string[] = [];
const wordsOf = (locale: ContactLocale): ContactWords => {
  const t = createTranslator({
    locale, messages: MESSAGES[locale] as never, namespace: "ContactMessages" as never, formats: FORMATS, timeZone: "UTC",
    onError: (error) => void missing.push(`${locale} ${error.message}`),
  }) as unknown as ContactWords;
  return (key, values) => t(key, values);
};
const WORDS: Record<ContactLocale, ContactWords> = { ar: wordsOf("ar"), en: wordsOf("en") };

// ── 1. The rule ─────────────────────────────────────────────────────────────

function rule() {
  console.log("Follow up — the rule");
  check("2 in a row, 21 days, 2 in a row", sameJson(FOLLOW_UP, { absencesInARow: 2, awayDays: 21, notDoneInARow: 2 }));
  const slot = (offset: number) => ({ date: day(offset), startTime: "16:00", timezone: TZ });
  const missed = (...offsets: number[]) => offsets.map((offset) => ({ ...slot(offset), closedAt: at(offset, 18) }));
  const undone = (...offsets: number[]) => offsets.map((offset) => ({ ...slot(offset), markedAt: at(offset + 7, 16) }));
  const klass = (more: Partial<FollowUpClass> = {}): FollowUpClass => ({ classGroupId: "c", activeSince: day(-90), misses: [], notDone: [], ...more });
  const stand = (classes: FollowUpClass[], more: Partial<FollowUpInput> = {}) =>
    followUpStanding({ classes, joinedAt: day(-90), lastCame: day(-5), floor: null, zone: TZ, now: NOW, ...more });
  const kinds = (...args: Parameters<typeof stand>) => stand(...args).reasons.map((reason) => `${reason.kind}:${reason.count}`).join();

  check("absent once is no reason, twice in a row is", kinds([klass({ misses: missed(-3) })]) === "" && kinds([klass({ misses: missed(-3, -4) })]) === "absent:2");
  check("each class counts its own: once in two classes is no reason", kinds([klass({ misses: missed(-3) }), klass({ classGroupId: "d", misses: missed(-2) })]) === "");
  check("an absence from before they joined this class again does not count", kinds([klass({ misses: missed(-3, -10), activeSince: day(-6) })]) === "");
  check("21 days without coming, with a session missed in them: away. 20 days: not yet", kinds([klass({ misses: missed(-3) })], { lastCame: day(-21) }) === "away:21" && kinds([klass({ misses: missed(-3) })], { lastCame: day(-20) }) === "");
  check("a class on holiday or a paused branch held no session: nobody is away", kinds([klass({ misses: missed(-25) })], { lastCame: day(-32) }) === "" && kinds([klass()], { lastCame: day(-60) }) === "");
  check("who joined yesterday is not away, whatever the class did before", kinds([klass({ misses: missed(-3, -10), activeSince: at(-1) })], { joinedAt: at(-1), lastCame: null }) === "");
  check("who never came counts from the day they joined", kinds([klass({ misses: missed(-3), activeSince: day(-30) })], { joinedAt: day(-30), lastCame: null }) === "away:30");
  check("homework not done twice in a row; once is no reason", kinds([klass({ notDone: undone(-7, -14) })]) === "homework:2" && kinds([klass({ notDone: undone(-7) })]) === "");
  check("every reason is said, the longest away first", kinds([klass({ misses: missed(-3, -10), notDone: undone(-24, -31) })], { lastCame: day(-31) }) === "away:31,absent:2,homework:2");
  check("a branch whose staff read fewer than 21 days cannot know who is away, and says so", !awayIsKnown(day(-20), TZ, NOW) && awayIsKnown(day(-21), TZ, NOW) && awayIsKnown(null, TZ, NOW) && kinds([klass({ misses: missed(-3) })], { lastCame: null, floor: day(-20) }) === "");
  const seen = (more: Partial<FollowUpInput>) => json(stand([klass({ misses: missed(-3, -4) })], more).seen);
  check(
    "the last time they came: the day, or that they never did, or that it is older than staff may read",
    seen({}) === json({ kind: "came", date: day(-5) }) && seen({ lastCame: null, joinedAt: day(-8) }) === json({ kind: "never", date: day(-8) }) && seen({ lastCame: null, floor: day(-30) }) === json({ kind: "before", date: day(-30) }),
  );
  const twice = stand([klass({ misses: missed(-3, -10) })]);
  check("contacted after the last absence: off the list; before it: on it", !needsFollowUp(twice, at(-2)) && needsFollowUp(twice, at(-5)) && needsFollowUp(twice, null));
  const row = { reasons: stand([klass({ misses: missed(-3, -10) }), klass({ classGroupId: "d", misses: missed(-2) })], { lastCame: day(-31) }).reasons, classIds: ["c", "d"] };
  const filter = (reason: Parameters<typeof matchesFollowUp>[1]["reason"], ...ids: string[]) => matchesFollowUp(row, { reason, classIds: ids.length ? new Set(ids) : null });
  check("the filters: away is about every class they missed, absent about its own", filter(null) && filter("away", "d") && filter("absent", "c") && !filter("absent", "d") && !filter("homework") && !filter(null, "x"));
  const long = normalizeContactNote("x".repeat(CONTACT_NOTE_MAX + 1));
  check("a note of 300 characters, counted after trimming; an empty one is none", !long.ok && normalizeContactNote(` ${"x".repeat(CONTACT_NOTE_MAX)} `).ok && sameJson(normalizeContactNote(" \r\n "), { ok: true, note: null }));
}

// ── 2. The messages ─────────────────────────────────────────────────────────

const MONEY = /EGP|£|ج\.م|جنيه|price|paid|سعر|دفع|مبلغ/i;

function messages() {
  console.log("\nThe ready messages, both languages");
  const people = { sender: { en: "Nour Center", ar: "مركز نور" }, student: { en: "Sara", ar: "سارة" } };
  const physics = { en: "Physics", ar: "الفيزياء" };
  const none = { en: "", ar: "" };
  const slot = { date: new Date("2026-10-06T00:00:00Z"), time: "16:00" };
  const facts: ContactFacts[] = [physics, none].flatMap((subject): ContactFacts[] => [
    { topic: "absentOnce", subject, ...slot }, { topic: "sessionCancelled", subject, ...slot }, { topic: "bookingMissed", subject, ...slot },
    { topic: "notLetIn", subject, ...slot, type: "HOMEWORK" }, { topic: "notLetIn", subject, ...slot, type: "EXAM" },
    { topic: "sessionMoved", subject, ...slot, newDate: new Date("2026-10-08T00:00:00Z"), newTime: "18:30" },
    ...[2, 3, 11, 100].flatMap((count): ContactFacts[] => [{ topic: "absentSeveral", subject, count }, { topic: "homeworkNotDone", subject, count }]),
  ]).concat([{ topic: "away", since: slot.date }, { topic: "away", since: null }, { topic: "own" }]);
  const all = CONTACT_LOCALES.flatMap((locale) => CONTACT_AUDIENCES.flatMap((to) => facts.map((fact) => ({ locale, to, fact, text: contactMessage(fact, people, to, locale, WORDS[locale]) }))));
  const bad = all.filter(({ text }) => /[{}]|undefined|null|NaN|ContactMessages|\s{2,}(?!$)|\s[.,؟?،]/.test(text.replace("\n", " ").trimEnd()));
  check(`${all.length} messages, nothing left unfilled, no word missing`, bad.length === 0 && missing.length === 0, [...bad.map((row) => row.text), ...missing].slice(0, 3).join(" | "));
  check("each starts with a greeting that says who is writing", all.every(({ text, locale }) => text.split("\n")[0]!.includes(people.sender[locale])));
  check("a parent reads the student's name, in the message's own language", all.filter((row) => row.to === "parent" && row.fact.topic !== "own").every(({ text, locale }) => text.split("\n")[1]!.includes(people.student[locale])));
  check("the student is written to, never about", all.filter((row) => row.to === "student" && row.fact.topic !== "own").every(({ text }) => !/Sara|سارة/.test(text.split("\n")[1]!)));
  check("Arabic is all Arabic, English all English", all.every(({ text, locale }) => (locale === "ar" ? !/[A-Za-z]/.test(text) : !/[؀-ۿ]/.test(text))));
  check("no money in any of them", all.every(({ text }) => !MONEY.test(text)));
  const say = (topic: ContactFacts["topic"], locale: ContactLocale, to: "parent" | "student" = "parent") => all.find((row) => row.fact.topic === topic && row.locale === locale && row.to === to)!.text;
  check("the batch's own example, word for word", say("absentSeveral", "en") === "Hello, this is Nour Center.\nSara was absent from the last 2 Physics sessions. Is everything all right?", say("absentSeveral", "en"));
  check("Arabic says two, a few and many as Arabic does", ["آخر حصتين", "آخر ٣ حصص", "آخر ١١ حصة", "آخر ١٠٠ حصة"].every((part) => all.some(({ text }) => text.includes(part))) && ["آخر مرتين", "آخر ٣ مرات", "آخر ١١ مرة"].every((part) => all.some(({ text }) => text.includes(part))), say("absentSeveral", "ar"));
  check("a moved session gives the new time", /The new time is .*8.* at .*6:30/.test(say("sessionMoved", "en")) && /الموعد الجديد: .*٨.* الساعة .*٦:٣٠/.test(say("sessionMoved", "ar")), say("sessionMoved", "ar"));
  check("'Write your own' is the greeting alone, ready to be typed after", say("own", "en") === "Hello, this is Nour Center.\n" && say("own", "ar", "student") === "السلام عليكم سارة، معك مركز نور.\n");
}

// ── 3. The numbers ──────────────────────────────────────────────────────────

function numbers() {
  console.log("\nThe numbers");
  const blank: Record<"phone" | "altPhone" | "parentPhone" | "parentAltPhone", string | null> = { phone: null, altPhone: null, parentPhone: null, parentAltPhone: null };
  const typed = ["01012345678", "٠١٠١٢٣٤٥٦٧٨", "۰۱۰ ۱۲۳۴ ۵۶۷۸", "+20 101 234 5678", "0020-101-234-5678", "1012345678", "‎٠١٠-١٢٣٤-٥٦٧٨"];
  const chats = typed.map((parentPhone) => contactNumbers({ ...blank, parentPhone })).map(([row]) => (row ? whatsAppMessageUrl(row.phone, "أهلًا & 1+1") : "none"));
  check("a number typed any way, Arabic digits too, opens the same chat with the whole text", new Set(chats).size === 1 && chats[0] === `https://wa.me/201012345678?text=${encodeURIComponent("أهلًا & 1+1")}`, chats.join(" "));
  const order = (record: Partial<typeof blank>) => contactNumbers({ ...blank, ...record }).map((row) => `${row.person}:${row.phone.slice(-1)}`).join();
  check("the parent first, then their second number, then the student", order({ phone: "01012345673", parentPhone: "01012345671", parentAltPhone: "01012345672" }) === "parent:1,parentAlt:2,student:3");
  check("a missing number, or one that is no phone, is not offered; the same one twice is offered once", order({ parentPhone: "02 2345 678", phone: "01012345673", parentAltPhone: "010 1234 5673" }) === "parentAlt:3" && order({}) === "");
  check("the student's other number stands in for a missing one", order({ altPhone: "01012345674" }) === "student:4");
}

// ── 4. The list ─────────────────────────────────────────────────────────────

const STAFF_RIGHTS = ["student.manage", "student.followUp", "session.view", "class.manage", "approvals.manage", "reception.use", "attendance.record"] as const satisfies readonly Permission[];
type Record_ = { id: string; userId: string; centerId: string };

async function branch(w: FamilyWorld, tag: string) {
  const s = await schoolAt(prisma, w, tag);
  await prisma.permissionGrant.createMany({
    data: (["OWNER", "MANAGER", "RECEPTIONIST"] as const).flatMap((role) => STAFF_RIGHTS.map((action) => scopedData(s.at.id, { role, action, allowed: true }))),
    skipDuplicates: true,
  });
  const hire = async (role: Role, name: string) => {
    const user = await w.person(`${tag}-${name}`);
    await prisma.membership.create({ data: scopedData(s.at.id, { userId: user.id, role, joinedAt: new Date(), firstName: "Desk", lastName: name }) });
    return user;
  };
  const allow = (role: Role, action: Permission, allowed: boolean) =>
    prisma.permissionGrant.upsert({ where: { centerId_role_action: { centerId: s.at.id, role, action } }, update: { allowed }, create: scopedData(s.at.id, { role, action, allowed }) });
  /** A session that is over, closed at the end of its day. */
  const held = (offset: number, classGroupId = s.mine.id, more: Parameters<typeof s.session>[3] = {}) =>
    s.session(classGroupId, s.teacher.id, offset, { status: "COMPLETED", closedAt: at(offset + 1, 0), ...more });
  const attend = (session: { id: string }, record: Record_, attendanceStatus: AttendanceStatus, more: { isDropIn?: boolean } = {}) =>
    prisma.sessionAttendee.create({ data: scopedData(s.at.id, { sessionId: session.id, studentProfileId: record.id, attendanceStatus, recordedBy: s.owner.id, ...more }) });
  const homework = async (session: { id: string }) => prisma.notebookHomework.create({ data: scopedData(s.at.id, { sessionId: session.id, text: "Pages 1 to 3", givenBy: s.teacher.id }) });
  const ticked = (given: { id: string }, record: Record_, status: NotebookMark, markedAt: Date) =>
    prisma.notebookHomeworkMark.create({ data: scopedData(s.at.id, { homeworkId: given.id, studentProfileId: record.id, status, markedAt, markedBy: s.teacher.id }) });
  const scope = (more: Partial<FollowUpScope> = {}): FollowUpScope => ({ centerId: s.at.id, floor: null, zone: TZ, now: NOW, ...more });
  const enrolled = async (name: string, activeSince = day(-40), classGroupId = s.mine.id, more: Parameters<typeof s.student>[1] = {}): Promise<Record_> => {
    const record = await s.student(name, more);
    await s.enrol(record, classGroupId, activeSince);
    return { ...record, centerId: s.at.id };
  };
  const card = (record: { id: string }, place: ContactPlace = { kind: "student" }, now = NOW, more: { sayParentUsesApp?: boolean; centerId?: string } = {}) =>
    contactCard(prisma, {
      ...scope({ now }), studentProfileId: record.id, place, locale: "en", sender: inBoth((locale) => (locale === "en" ? "Nour Center" : "مركز نور")), words: WORDS, sayParentUsesApp: true, ...more,
    });
  return { ...s, hire, allow, held, attend, homework, ticked, scope, enrolled, card };
}
type Branch = Awaited<ReturnType<typeof branch>>;

async function list(w: FamilyWorld) {
  console.log("\nWho is on the list");
  const s = await branch(w, "main");
  const far = await branch(w, "far");
  const holiday = await s.klass(s.teacher.id);
  const other = await s.klass(s.colleague.id);
  const names = new Map<string, string>();
  const make = async (name: string, ...rest: [Date?, string?]) => {
    const record = await s.enrolled(name, ...rest);
    names.set(record.id, name);
    return record;
  };
  const [first, second, third, fourth] = [await s.held(-28), await s.held(-14), await s.held(-7), await s.held(-3)];
  // On the list.
  const yara = await make("Yara");
  await s.attend(first, yara, "PRESENT");
  for (const session of [second, third, fourth]) await s.attend(session, yara, "ABSENT");
  const sara = await make("Sara");
  await s.attend(second, sara, "LATE");
  for (const session of [third, fourth]) await s.attend(session, sara, "ABSENT");
  const homer = await make("Homer");
  for (const session of [first, second, third, fourth]) await s.attend(session, homer, "PRESENT");
  const [h1, h2, h3] = [await s.homework(first), await s.homework(second), await s.homework(third)];
  await s.ticked(h1, homer, "NOT_DONE", at(-14, 16));
  // The second one was not checked for this student: skipped, never "not done".
  await s.ticked(h3, homer, "NOT_DONE", at(-3, 16));
  // Not on it.
  const omar = await make("Omar");
  await s.attend(third, omar, "PRESENT");
  await s.attend(fourth, omar, "ABSENT");
  const partly = await make("Partly");
  await s.attend(fourth, partly, "PRESENT");
  await s.ticked(h1, partly, "NOT_DONE", at(-14, 16));
  await s.ticked(h2, partly, "PARTLY", at(-7, 16));
  await s.ticked(h3, partly, "NOT_DONE", at(-3, 16));
  const beach = await make("Holiday", day(-60), holiday.id);
  await s.attend(await s.held(-35, holiday.id), beach, "PRESENT");
  await s.attend(await s.held(-28, holiday.id), beach, "ABSENT");
  const fresh = await make("Yesterday", at(-1));
  const elsewhere = await make("Elsewhere");
  await s.enrol(elsewhere, other.id, day(-40));
  await s.attend(first, elsewhere, "PRESENT");
  await s.attend(fourth, elsewhere, "ABSENT");
  await s.attend(await s.held(-5, other.id), elsewhere, "PRESENT");
  const visitor = await make("Dropin");
  for (const session of [third, fourth]) await s.attend(session, visitor, "ABSENT", { isDropIn: true });
  const early = await make("Openday");
  await s.attend(third, early, "PRESENT");
  await s.attend(fourth, early, "ABSENT");
  const open = await s.session(s.mine.id, s.teacher.id, 0);
  await s.attend(open, early, "ABSENT");
  const gone: Record_[] = [];
  for (const [name, status] of [["Removed", "REMOVED"], ["Blocked", "BLOCKED"], ["Inactive", "ACTIVE"], ["Ended", "ACTIVE"]] as const satisfies readonly (readonly [string, EnrollmentStatus])[]) {
    const record = await make(name, day(-40), name === "Ended" ? (await s.klass(s.teacher.id, { endDate: day(-1) })).id : s.mine.id);
    for (const session of name === "Ended" ? [] : [third, fourth]) await s.attend(session, record, "ABSENT");
    await prisma.enrollment.updateMany({ where: { studentProfileId: record.id }, data: { status } });
    if (name === "Inactive") await prisma.studentProfile.update({ where: { id: record.id }, data: { active: false } });
    if (name === "Ended") {
      const { classGroupId } = await prisma.enrollment.findFirstOrThrow({ where: { studentProfileId: record.id } });
      for (const offset of [-8, -4]) await s.attend(await s.held(offset, classGroupId), record, "ABSENT");
    }
    gone.push(record);
  }
  // Another branch, the same person: their absences there are that branch's.
  const twin = { ...(await w.studentAt(far.at, { userId: omar.userId, first: "Omar" })), centerId: far.at.id };
  await far.enrol({ id: twin.id }, far.mine.id, day(-40));
  for (const offset of [-7, -3]) await far.attend(await far.held(offset), twin, "ABSENT");

  const rows = async (more: Partial<FollowUpScope> = {}) => followUpRows(prisma, s.scope(more));
  const say = (found: Awaited<ReturnType<typeof rows>>) => found.map((row) => `${names.get(row.studentProfileId) ?? "?"} ${row.reasons.map((reason) => `${reason.kind}:${reason.count}`).join("+")}`);
  const now = await rows();
  check("absent twice in a row, away for weeks, homework not done twice: three students, the longest away first", sameJson(say(now), ["Yara away:28+absent:3", "Sara absent:2", "Homer homework:2"]), json(say(now)));
  check("the Dashboard counts the same", (await followUpCount(prisma, s.scope())) === 3);
  check("a class on holiday makes nobody away, and who joined yesterday is not there", !now.some((row) => [beach.id, fresh.id].includes(row.studentProfileId)));
  check("removed, blocked, inactive, or a class that has ended: not there", !now.some((row) => gone.some((record) => record.id === row.studentProfileId)));
  check("a visitor who did not come, and a session still open, make no absence", !now.some((row) => [visitor.id, early.id].includes(row.studentProfileId)));
  check("another branch's absences are that branch's: one row there, none here", sameJson((await followUpRows(prisma, far.scope())).map((row) => row.studentProfileId), [twin.id]) && !now.some((row) => row.studentProfileId === omar.id));
  const streaks = await Promise.all([yara, sara, omar].map((record) => consecutiveAbsenceCount(prisma, s.at.id, s.mine.id, record.id, day(0))));
  check("the same streak that the student's page and the receipt show", sameJson(streaks, [3, 2, 1]), json(streaks));
  const last = now.map((row) => `${row.seen.kind} ${dateKey(row.seen.date)}`);
  check("the last time each came, at anything here", sameJson(last, [`came ${dateKey(day(-28))}`, `came ${dateKey(day(-14))}`, `came ${dateKey(day(-3))}`]), json(last));

  console.log("\nInside the branch's window");
  const windowed = await rows({ floor: day(-10) });
  check("only the absences staff may read; away is unknown, so it is not said", sameJson(say(windowed).sort(), ["Sara absent:2", "Yara absent:2"]) && windowed.every((row) => row.seen.kind === "before" && row.seen.date.getTime() === day(-10).getTime()), json(windowed));
  check("nothing older than the window at all", (await rows({ floor: day(-2) })).length === 0);

  console.log("\nContacted");
  const before = json(await prisma.enrollment.findMany({ where: { centerId: s.at.id }, orderBy: { id: "asc" } })) + json(await prisma.sessionAttendee.findMany({ where: { centerId: s.at.id }, orderBy: { id: "asc" } }));
  const mark = (record: { id: string }, result: ContactResult, note: string | null, when = NOW, centerId = s.at.id) =>
    markContacted(prisma, { centerId, studentProfileId: record.id, result, note, actorUserId: s.manager.id, now: when });
  check("one press, with a result and a note", (await mark(sara, "STOPPED", "  Secretnote: moved to Giza  ")).ok && sameJson((await listContacts(prisma, s.at.id, sara.id)).map((row) => [row.result, row.note, row.contactedBy]), [["STOPPED", "Secretnote: moved to Giza", s.manager.id]]));
  check("the student leaves the list, the others stay", sameJson(say(await rows()), ["Yara away:28+absent:3", "Homer homework:2"]));
  check("…and nothing else changed: 'Will not come' removes nobody", before === json(await prisma.enrollment.findMany({ where: { centerId: s.at.id }, orderBy: { id: "asc" } })) + json(await prisma.sessionAttendee.findMany({ where: { centerId: s.at.id }, orderBy: { id: "asc" } })));
  const [again, , both] = await Promise.all([mark(sara, "STOPPED", "Secretnote: moved to Giza", at(0, 12, 0)), null, mark(sara, "STOPPED", "Secretnote: moved to Giza", at(0, 12, 0))]);
  check("the same press sent again is one contact", again.ok && both.ok && (await listContacts(prisma, s.at.id, sara.id)).length === 1);
  check("a note of 301 characters is refused, and by the database too", !(await mark(sara, "OTHER", "x".repeat(301))).ok && (await prisma.studentContact.create({ data: { centerId: s.at.id, studentProfileId: sara.id, result: "OTHER", note: "x".repeat(301), contactedBy: s.manager.id } }).then(() => false, () => true)));
  check("another branch cannot mark this student", !(await mark(sara, "OTHER", null, NOW, far.at.id)).ok);
  check("the reasons are still known where Contact is opened", (await followUpOf(prisma, s.scope(), sara.id))?.reasons.length === 1);
  const later = await s.held(1);
  await s.attend(later, sara, "ABSENT");
  const back = await rows({ now: at(2) });
  check("absent again: back on the list, with every reason and the last contact", back.some((row) => row.studentProfileId === sara.id && row.reasons[0]?.count === 3 && row.lastContact?.result === "STOPPED"), json(say(back)));
  const log = await prisma.auditLog.findMany({ where: { centerId: s.at.id, action: "student.contact" } });
  check("one row in the log, with the result and never the note", log.length === 1 && sameJson(log[0]!.after, { result: "STOPPED" }) && log[0]!.actorUserId === s.manager.id && !json(log).includes("Secretnote"), json(log));
  check("a private workspace has no follow-up to write", await privateTeacher(prisma, w, "nomark").then(async (p) => !(await mark({ id: await p.add("Hana", "01055500012") }, "OTHER", null, NOW, p.at.id)).ok));
}

// ── 5. The window ───────────────────────────────────────────────────────────

async function windowCases(w: FamilyWorld) {
  console.log("\nThe Contact window, place by place");
  const s = await branch(w, "card");
  const far = await branch(w, "cardfar");
  const [physics, english] = [s.mine, s.theirs];
  await prisma.catalogSubject.update({ where: { id: physics.subjectId! }, data: { nameEn: `${w.run} Physics` } });
  const [old, third, fourth] = [await s.held(-14), await s.held(-7), await s.held(-3)];
  const sara = await s.enrolled("Sara", day(-40), physics.id, { parentPhone: "٠١٠ ١٢٣٤ ٥٦٧٨", parentAltPhone: "+201012345679", phone: "+201012345670" });
  await s.attend(old, sara, "PRESENT");
  for (const session of [third, fourth]) await s.attend(session, sara, "ABSENT");
  const topics = (found: Awaited<ReturnType<typeof s.card>>) => found?.messages.map((row) => row.topic).join() ?? "none";
  const open = await s.card(sara);
  check("her three numbers, the parent's first", sameJson(open?.numbers, [
    { person: "parent", phone: "+201012345678", shown: formatPhone("+201012345678") }, { person: "parentAlt", phone: "+201012345679", shown: formatPhone("+201012345679") }, { person: "student", phone: "+201012345670", shown: formatPhone("+201012345670") },
  ]) && open?.parentUsesApp === false, json(open?.numbers));
  check("the message fits why she is on the list, and 'write your own' is always the last", topics(open) === "absentSeveral,own" && open!.messages[0]!.text.parent.en.includes("Sara was absent from the last 2") && open!.messages[0]!.text.parent.ar.includes("آخر حصتين"));
  check("from a class: that class only", topics(await s.card(sara, { kind: "class", classGroupId: physics.id })) === "absentSeveral,own" && topics(await s.card(sara, { kind: "class", classGroupId: english.id })) === "own");
  check("from the last session she missed: both; from the one before it: that one alone", topics(await s.card(sara, { kind: "session", sessionId: fourth.id })) === "absentSeveral,absentOnce,own" && topics(await s.card(sara, { kind: "session", sessionId: third.id })) === "absentOnce,own");
  check("from a session she came to, and from a request in Approvals: her own words only", topics(await s.card(sara, { kind: "session", sessionId: old.id })) === "own" && topics(await s.card(sara, { kind: "request" })) === "own");
  check("a session of another branch says nothing, and its student is not found", topics(await s.card(sara, { kind: "session", sessionId: (await far.held(-3)).id })) === "own" && (await far.card(sara)) === null && (await s.card(sara, { kind: "student" }, NOW, { centerId: far.at.id })) === null);

  const away = await s.enrolled("Away", day(-40));
  await s.attend(await s.held(-30), away, "PRESENT");
  await s.attend(third, away, "PRESENT", { isDropIn: true }).then(() => prisma.sessionAttendee.deleteMany({ where: { studentProfileId: away.id, sessionId: third.id } }));
  await s.attend(fourth, away, "ABSENT");
  const missed = await s.card(away);
  check("who has not come for a while: since when; and the one session missed", topics(missed) === "away,absentOnce,own" && missed!.messages[0]!.text.parent.en.includes("We have not seen Away since"), topics(missed));

  console.log("\nCancelled and moved");
  const omar = await s.enrolled("Omar", day(-40), physics.id, { parentPhone: "+201012345671" });
  const late = await s.enrolled("Joinslater", at(20));
  const guest = await s.student("Guest");
  const asked = await s.student("Asked");
  const ahead = await s.session(physics.id, s.teacher.id, 2);
  await prisma.sessionBooking.createMany({
    data: [scopedData(s.at.id, { sessionId: ahead.id, studentId: guest.userId, status: "CONFIRMED" as const, resolvedAt: at(-1) }), scopedData(s.at.id, { sessionId: ahead.id, studentId: asked.userId, status: "PENDING" as const })],
  });
  const tell = async (sessionId: string, now = NOW, centerId = s.at.id) => studentsToTell(prisma, { centerId, sessionId, floor: null, zone: TZ, now, locale: "en" });
  const whom = (found: Awaited<ReturnType<typeof tell>>) => (found ? `${found.change.kind}: ${found.students.map((row) => row.name.split(" ")[0]).join()}` : "nothing");
  check("a session that takes place as planned has nobody to tell", (await tell(ahead.id)) === null);
  const moved = await rescheduleSession(prisma, s.at.id, ahead.id, { date: day(4), startTime: "18:30", endTime: "20:30" }, CONFLICT_POLICY, "en", { now: NOW, confirmConflicts: true });
  if (!moved.ok) throw new Error(`fixture: reschedule ${json(moved)}`);
  const expected = "Away,Guest,Omar,Sara";
  check("moved: its class and who had a place booked, on the old page and the new; not who joins later, nor an unanswered request", whom(await tell(ahead.id)) === `sessionMoved: ${expected}` && whom(await tell(moved.session.id)) === `sessionMoved: ${expected}`, whom(await tell(ahead.id)));
  const told = await s.card(omar, { kind: "session", sessionId: moved.session.id });
  check("the message has the old time and the new one", topics(told) === "sessionMoved,own" && /at 4:00.*has moved\. The new time is .* at 6:30/.test(told!.messages[0]!.text.parent.en), told?.messages[0]?.text.parent.en);
  const twice = await rescheduleSession(prisma, s.at.id, moved.session.id, { date: day(6), startTime: "10:00", endTime: "12:00" }, CONFLICT_POLICY, "en", { now: NOW, confirmConflicts: true });
  if (!twice.ok) throw new Error(`fixture: reschedule ${json(twice)}`);
  check("moved again: told by where it is now", /The new time is .* at 10:00/.test((await s.card(omar, { kind: "session", sessionId: ahead.id }))!.messages[0]!.text.parent.en) && whom(await tell(ahead.id)) === `sessionMoved: ${expected}`);
  check("once it has started there is nothing left to tell", (await tell(ahead.id, at(6, 10, 1))) === null && whom(await tell(ahead.id, at(6, 9, 59))) === `sessionMoved: ${expected}`);
  const off = await s.session(physics.id, s.teacher.id, 1);
  if (!(await cancelSession(prisma, s.at.id, off.id, { now: NOW })).ok) throw new Error("fixture: cancel");
  const cancelled = await s.card(sara, { kind: "session", sessionId: off.id });
  check("cancelled: the class, until its day is over", whom(await tell(off.id)) === "sessionCancelled: Away,Omar,Sara" && topics(cancelled) === "sessionCancelled,own" && (await tell(off.id, at(2, 0, 1))) === null, whom(await tell(off.id)));
  const hours = await s.session(physics.id, s.teacher.id, 3, { scheduledStartTime: "16:00", startTime: "17:00", endTime: "19:00" });
  check("new hours on the same day are a move too", whom(await tell(hours.id)) === "sessionMoved: Away,Omar,Sara" && /at 4:00.*at 5:00/.test((await s.card(omar, { kind: "session", sessionId: hours.id }))!.messages[0]!.text.parent.en));
  check("another branch is told nothing", (await tell(ahead.id, NOW, far.at.id)) === null);
  check("who joins later is not in it", !(await tell(ahead.id))!.students.some((row) => row.id === late.id));

  console.log("\nBooked and did not arrive");
  const today = await s.session(physics.id, s.teacher.id, 0, { startTime: "10:00", endTime: "13:00" });
  await prisma.sessionBooking.create({ data: scopedData(s.at.id, { sessionId: today.id, studentId: guest.userId, status: "CONFIRMED" as const, resolvedAt: at(-1) }) });
  check("a message once the session has begun, not before", topics(await s.card(guest, { kind: "session", sessionId: today.id })) === "bookingMissed,own" && topics(await s.card(guest, { kind: "session", sessionId: today.id }, at(0, 9))) === "own");

  console.log("\nNo number, and a parent who uses KayEdu");
  const child = await w.person("kid", { first: "Lina" });
  const record = await w.studentAt(s.at, { userId: child.id, first: "Lina", phone: "+201012345675" });
  const bare = await s.student("Bare");
  const nothing = await s.card(bare);
  check("no phone at all: no number, and the window can still open", sameJson(nothing?.numbers, []) && nothing?.parentUsesApp === false && topics(nothing) === "own");
  const theirs = await w.freePhone();
  const parent = await w.person("mother", { intent: "PARENT", phone: theirs, first: "Parentname" });
  await w.accept(parent, await w.codeFrom(s.at, record, s.manager));
  const linked = await s.card(record);
  check("a linked parent with no number on the record: said, and never their number, name or id", linked?.parentUsesApp === true && sameJson(linked.numbers.map((row) => row.person), ["student"]) && ![theirs, theirs.slice(3), parent.id, "Parentname"].some((secret) => json(linked).includes(secret)), json(linked));
  const elsewhere = await w.studentAt(far.at, { userId: child.id, first: "Lina" });
  check("a branch this parent does not open is not told that there is one", (await far.card(elsewhere))?.parentUsesApp === false);
  await prisma.studentProfile.update({ where: { id: record.id }, data: { parentPhone: "+201012345676" } });
  check("with a parent number on the record it is not said", (await s.card(record))?.parentUsesApp === false);
  const reach = await recordsWithPhone(prisma, s.at.id, [record.userId, bare.userId, sara.userId]);
  check("Approvals: only a student with a record here and a phone on it", sameJson([...reach.keys()].sort(), [record.userId, sara.userId].sort()) && (await recordsWithPhone(prisma, far.at.id, [record.userId, sara.userId])).size === 0);

  const everything = json([open, told, cancelled, missed, linked]);
  check("no message names another student, or money", !/Joinslater|Guest|Asked/.test(everything) && !MONEY.test(everything) && !json([told, cancelled!.messages]).includes("Away"));
}

// ── 6. Who ──────────────────────────────────────────────────────────────────

type Answer = { card?: { numbers: { phone: string }[]; parentUsesApp: boolean; messages: { text: { parent: { en: string } } }[] }; error?: string };
type CenterActions = { loadContactAction: (input: ContactCardInput) => Promise<Answer>; markContactedAction: (state: object, data: FormData) => Promise<{ status?: string; error?: string; classes?: { name: string }[] }> };
type WorkspaceActions = { loadWorkspaceContactAction: (workspaceId: string, input: ContactCardInput) => Promise<Answer> };

const PHONE = { parent: "+201098765431", alt: "+201098765432", student: "+201098765433" };
/** However a page might write one of them. */
const PHONES_LEAK = /9876\s?543[123]/;

async function who(w: FamilyWorld) {
  console.log("\nWho may, by direct call of the app's own actions");
  const s = await branch(w, "who");
  const far = await branch(w, "whofar");
  const sara = await s.enrolled("Sara", day(-40), s.mine.id, { parentPhone: PHONE.parent, parentAltPhone: PHONE.alt, phone: PHONE.student });
  for (const offset of [-7, -3]) await s.attend(await s.held(offset), sara, "ABSENT");
  const [desk, books] = [await s.hire("RECEPTIONIST", "desk"), await s.hire("ACCOUNTANT", "books")];
  const { loadContactAction, markContactedAction } = await realActions<CenterActions>("app/[locale]/(center)/contact-actions.ts");
  const load = async (user: { id: string }, centerId = s.at.id, input: ContactCardInput = { studentProfileId: sara.id, place: { kind: "student" } }) => {
    signIn(user.id, centerId);
    const got = await loadContactAction(input).catch((error: Error): Answer => ({ error: error.message }));
    return got.card ? `card ${got.card.numbers.length}` : (got.error ?? "?");
  };
  const mark = async (user: { id: string }, result: string, note = "", centerId = s.at.id) => {
    signIn(user.id, centerId);
    return markContactedAction({}, form({ locale: "en", studentProfileId: sara.id, result, note })).catch((error: Error) => ({ error: error.message, status: undefined, classes: undefined }));
  };

  check("an Owner, a Manager and a Receptionist open it", sameJson([await load(s.owner), await load(s.manager), await load(desk)], ["card 3", "card 3", "card 3"]));
  await s.allow("TEACHER", "student.manage", true);
  const refused = [await load(s.teacher), await load(books), await load(far.manager, far.at.id), await load({ id: sara.userId })];
  check("a teacher at a branch gets no phone, not even with a stray stored right; nor an Accountant, another branch or the student", refused.every((answer) => !answer.startsWith("card")) && sameJson(refused.slice(0, 3), ["forbidden", "forbidden", "notFound"]), json(refused));
  check("a made-up place or student is not found", (await load(desk, s.at.id, { studentProfileId: sara.id, place: { kind: "everyone" } as never })) === "notFound" && (await load(desk, s.at.id, { studentProfileId: randomUUID(), place: { kind: "student" } })) === "notFound");

  check("a Receptionist marks her; a teacher, an Accountant and another branch do not", sameJson([(await mark(desk, "WILL_COME")).status, (await mark(s.teacher, "OTHER")).status, (await mark(books, "OTHER")).status, (await mark(far.manager, "OTHER", "", far.at.id)).status], ["contacted", undefined, undefined, undefined]) && (await listContacts(prisma, s.at.id, sara.id)).length === 1);
  const stopped = await mark(s.manager, "STOPPED", "Secretnote");
  // UP2 (D-UP2-4), OLD -> NEW given: every answer but "Will come" offers her classes, to whoever may manage classes.
  check("'Will not come' offers the class she is still in, and removes nobody", stopped.classes?.length === 1 && (await prisma.enrollment.count({ where: { studentProfileId: sara.id, status: "ACTIVE" } })) === 1);
  await s.allow("RECEPTIONIST", "class.manage", false);
  check("…to somebody who may not manage classes it names none", sameJson(await mark(desk, "STOPPED", "again"), { status: "contacted" }));
  check("a result that is not one, or a note that is too long, writes nothing", (await mark(desk, "PAID")).error === "notFound" && (await mark(desk, "OTHER", "x".repeat(301))).error === "tooLong");
  await s.allow("MANAGER", "student.followUp", false);
  check("switched off for a Manager: no contact is written, and the numbers stay with the right that shows them today", (await mark(s.manager, "OTHER")).error === "forbidden" && (await load(s.manager)) === "card 3");
  await s.allow("MANAGER", "student.manage", false);
  check("without the right to students there is no window either", (await load(s.manager)) === "forbidden");

  const holders = (Object.keys(DEFAULT_ROLE_GRANTS) as (keyof typeof DEFAULT_ROLE_GRANTS)[]).filter((role) => DEFAULT_ROLE_GRANTS[role].includes("student.followUp")).sort();
  check(
    "Follow up with students: Owner, Manager and Receptionist in the baseline, for the Owner to switch; never a Teacher or an Accountant",
    sameJson(holders, ["MANAGER", "OWNER", "RECEPTIONIST"]) && (["MANAGER", "RECEPTIONIST"] as const).every((role) => editableActionsFor(role).includes("student.followUp")) &&
      (["ACCOUNTANT", "TEACHER"] as const).every((role) => !can(role, "student.followUp", { "student.followUp": true }) && !editableActionsFor(role).includes("student.followUp")),
    holders.join(),
  );

  console.log("\nKayEdu in support mode");
  const admin = await w.person("admin");
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
  const support = await prisma.supportSession.create({ data: { centerId: s.at.id, adminUserId: admin.id, reason: "Gate", endsAt: new Date(Date.now() + 3_600_000) } });
  const written = (await listContacts(prisma, s.at.id, sara.id)).length;
  check("writes no contact in the branch's name", (await mark(admin, "OTHER", "support")).error === "forbidden" && (await listContacts(prisma, s.at.id, sara.id)).length === written);
  await prisma.supportSession.delete({ where: { id: support.id } });
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: false } });
}

// ── 7. A private workspace ──────────────────────────────────────────────────

async function workspace(w: FamilyWorld) {
  console.log("\nA private workspace");
  const p = await privateTeacher(prisma, w, "ws");
  await prisma.user.update({ where: { id: p.teacher.id }, data: { firstName: "Tarek", lastName: "Aziz", firstNameAr: "طارق", lastNameAr: "عزيز" } });
  const klass = await classAt(prisma, w, p.at, p.teacher.id, "none");
  const session = (offset: number, closedAt: Date | null) =>
    prisma.session.create({ data: scopedData(p.at.id, { classGroupId: klass.id, teacherId: p.teacher.id, date: day(offset), startTime: "10:00", endTime: "11:00", timezone: TZ, priceSnapshot: 12_000, ...(closedAt ? { status: "COMPLETED" as const, closedAt } : {}) }) });
  const student = { id: await p.add("Hana", PHONE.student, PHONE.parent) };
  await prisma.enrollment.create({ data: scopedData(p.at.id, { classGroupId: klass.id, studentProfileId: student.id, status: "ACTIVE", activeSince: day(-20) }) });
  const missed = await session(-3, at(-2, 0));
  await prisma.sessionAttendee.create({ data: scopedData(p.at.id, { sessionId: missed.id, studentProfileId: student.id, attendanceStatus: "ABSENT", recordedBy: p.teacher.id }) });

  const { loadWorkspaceContactAction } = await realActions<WorkspaceActions>("app/[locale]/(teacher)/teacher/workspaces/contact-actions.ts");
  const place = { kind: "session" as const, sessionId: missed.id };
  const load = async (user: { id: string }, id = student.id, workspaceId = p.at.id) => {
    signIn(user.id, "");
    return loadWorkspaceContactAction(workspaceId, { studentProfileId: id, place });
  };
  const own = await load(p.teacher);
  check("its teacher gets the numbers they typed, the parent's first", sameJson(own.card?.numbers.map((row) => row.phone), [PHONE.parent, PHONE.student]), json(own));
  // The person who writes is the teacher: read through the card itself, with the app's words.
  const card = await contactCard(prisma, { centerId: p.at.id, floor: null, zone: TZ, now: NOW, studentProfileId: student.id, place, locale: "en", sender: { en: "Tarek Aziz", ar: "طارق عزيز" }, words: WORDS, sayParentUsesApp: false });
  check("the message is from the teacher, not from the workspace", card!.messages[0]!.topic === "absentOnce" && card!.messages[0]!.text.parent.en.startsWith("Hello, this is Tarek Aziz.\nHana was absent") && /displayName\(ctx\.user, language\)/.test(code("app/[locale]/(teacher)/teacher/workspaces/contact-actions.ts")));

  const helper = await w.person("wshelper");
  await prisma.teacherAssistant.create({
    data: { teacherUserId: p.teacher.id, assistantUserId: helper.id, preset: "FULL", grants: { create: [...new Set([...PRESET_PERMISSIONS.FULL, "students.phones" as const, "checkin.workspace" as const])].map((permission) => ({ permission })) } },
  });
  const other = await privateTeacher(prisma, w, "wsother");
  const theirs = { id: await other.add("Zeina", "01055500013") };
  const answers = [await load(helper), await load(other.teacher), await load(p.teacher, theirs.id), await load(p.teacher, student.id, randomUUID())].map((row) => row.error ?? "card");
  check("nobody else: not an assistant who may read phones, not another teacher, and not a student of another workspace", sameJson(answers, ["forbidden", "forbidden", "notFound", "forbidden"]), json(answers));

  const parent = await w.person("wsmother", { intent: "PARENT", phone: await w.freePhone() });
  const bare = { id: await other.add("Noor", "01055500014") };
  await w.letInBefore(other.at, bare, parent);
  signIn(other.teacher.id, "");
  const quiet = await loadWorkspaceContactAction(other.at.id, { studentProfileId: bare.id, place: { kind: "student" } });
  check("it never says that a parent has an account", quiet.card?.parentUsesApp === false && quiet.card.numbers.length === 1);

  const T = "app/[locale]/(teacher)/teacher/workspaces/[id]";
  const [layout, page, list_, seen] = pageOutputs([
    { file: `${T}/layout.tsx`, userId: p.teacher.id, params: { id: p.at.id } },
    { file: `${T}/students/[studentId]/page.tsx`, userId: p.teacher.id, params: { id: p.at.id, studentId: student.id } },
    { file: `${T}/sessions/[sessionId]/page.tsx`, userId: p.teacher.id, params: { id: p.at.id, sessionId: missed.id } },
    { file: "app/[locale]/(assistant)/assistant/[teacherId]/workspaces/[id]/sessions/[sessionId]/page.tsx", userId: helper.id, params: { teacherId: p.teacher.id, id: p.at.id, sessionId: missed.id } },
  ]) as [Out, Out, Out, Out];
  check("the workspace has the window, with nothing to write a contact", layout.stopped.length === 0 && layout.output.includes("loadWorkspaceContactAction") && !layout.output.includes("markContactedAction"), json(layout.stopped));
  check("the button is on the student's page and the session's list", page.stopped.length + list_.stopped.length === 0 && page.output.includes("contact-button.tsx") && /"canContact":true/.test(list_.output), json([page.stopped, list_.stopped]));
  check("the assistant's page of the same session has none", seen.stopped.length === 0 && !/"canContact":true|contact-button\.tsx/.test(seen.output), json(seen.stopped));
}
type Out = ReturnType<typeof pageOutputs>[number];

// ── 8. What the pages send ──────────────────────────────────────────────────

const C = "app/[locale]/(center)";
const T = "app/[locale]/(teacher)/teacher";

async function pages(w: FamilyWorld) {
  console.log("\nWhat the pages send");
  const s = await branch(w, "pages");
  const child = await w.person("child", { first: "Lina" });
  const lina: Record_ = await w.studentAt(s.at, { userId: child.id, first: "Lina", phone: PHONE.student, parentPhone: PHONE.parent, parentAltPhone: PHONE.alt });
  await s.enrol(lina, s.mine.id, day(-15));
  const mona = await s.enrolled("Mona", day(-15));
  const [older, last] = [await s.held(-7), await s.held(-3)];
  for (const session of [older, last]) {
    await s.attend(session, lina, "ABSENT");
    await s.attend(session, mona, "PRESENT");
  }
  const off = await s.session(s.mine.id, s.teacher.id, 2);
  await cancelSession(prisma, s.at.id, off.id, { now: new Date() });
  const parent = await w.person("mother2", { intent: "PARENT" });
  await w.accept(parent, await w.codeFrom(s.at, lina, s.manager));
  const desk = await s.hire("RECEPTIONIST", "desk");
  const books = await s.hire("ACCOUNTANT", "books");
  // Two who ask for a place: one this branch knows and can call, one it has no number for.
  const stranger = await w.person("stranger", { first: "Stranger" });
  await prisma.reservation.createMany({ data: [child.id, stranger.id].map((studentId) => scopedData(s.at.id, { classGroupId: s.theirs.id, studentId })) });
  // Contacted long ago, before the last absence: on the list, with a note.
  await prisma.studentContact.create({ data: { centerId: s.at.id, studentProfileId: lina.id, result: "NO_ANSWER", note: "Secretnote", contactedBy: s.manager.id, contactedAt: at(-5) } });
  await prisma.user.update({ where: { id: s.teacher.id }, data: { premiumUntil: at(60) } });
  const helper = await w.person("helper3");
  await prisma.teacherAssistant.create({
    data: { teacherUserId: s.teacher.id, assistantUserId: helper.id, preset: "FULL", grants: { create: [...new Set([...PRESET_PERMISSIONS.FULL, "students.phones" as const])].map((permission) => ({ permission })) } },
  });

  const student = "app/[locale]/(student)/student";
  const family = "app/[locale]/(parent)/parent";
  const requests: (PageRequest & { key: string })[] = (["en", "ar"] as const).flatMap((locale): (PageRequest & { key: string })[] => [
    { key: "list", userId: desk.id, locale, file: `${C}/follow-up/page.tsx` },
    { key: "list homework", userId: desk.id, locale, file: `${C}/follow-up/page.tsx`, search: { reason: "homework" } },
    { key: "list books", userId: books.id, locale, file: `${C}/follow-up/page.tsx` },
    { key: "layout", userId: desk.id, locale, file: `${C}/layout.tsx` },
    { key: "layout books", userId: books.id, locale, file: `${C}/layout.tsx` },
    { key: "dashboard", userId: desk.id, locale, file: `${C}/dashboard/page.tsx` },
    { key: "dashboard books", userId: books.id, locale, file: `${C}/dashboard/page.tsx` },
    { key: "closed", userId: desk.id, locale, file: `${C}/sessions/[id]/page.tsx`, params: { id: last.id } },
    { key: "cancelled", userId: desk.id, locale, file: `${C}/sessions/[id]/page.tsx`, params: { id: off.id } },
    { key: "record", userId: desk.id, locale, file: `${C}/students/[id]/page.tsx`, params: { id: lina.id } },
    { key: "students", userId: desk.id, locale, file: `${C}/students/page.tsx` },
    { key: "class", userId: s.manager.id, locale, file: `${C}/classes/[id]/page.tsx`, params: { id: s.mine.id } },
    { key: "approvals", userId: s.manager.id, locale, file: `${C}/approvals/page.tsx` },
    { key: "teacher session", userId: s.teacher.id, locale, file: `${T}/sessions/[id]/page.tsx`, params: { id: last.id } },
    { key: "teacher class", userId: s.teacher.id, locale, file: `${T}/classes/[id]/page.tsx`, params: { id: s.mine.id } },
    { key: "teacher students", userId: s.teacher.id, locale, file: `${T}/students/page.tsx` },
    { key: "teacher student", userId: s.teacher.id, locale, file: `${T}/students/[id]/page.tsx`, params: { id: lina.id } },
    { key: "teacher dashboard", userId: s.teacher.id, locale, file: `${T}/dashboard/page.tsx` },
    { key: "helper class", userId: helper.id, locale, file: "app/[locale]/(assistant)/assistant/[teacherId]/classes/[id]/page.tsx", params: { teacherId: s.teacher.id, id: s.mine.id } },
    { key: "student schedule", userId: child.id, locale, file: `${student}/schedule/page.tsx` },
    { key: "student classes", userId: child.id, locale, file: `${student}/classes/page.tsx` },
    { key: "student performance", userId: child.id, locale, file: `${student}/performance/page.tsx` },
    { key: "parent schedule", userId: parent.id, locale, search: { child: lina.id }, file: `${family}/page.tsx` },
    { key: "parent performance", userId: parent.id, locale, search: { child: lina.id }, file: `${family}/performance/page.tsx` },
  ]);
  const got = pageOutputs(requests.map(({ file, userId, locale, params, search }): PageRequest => ({ file, userId, locale, params, search })));
  const of = (...keys: string[]) => got.map((row, index) => ({ ...row, key: requests[index]!.key, locale: requests[index]!.locale! })).filter((row) => keys.includes(row.key));
  const every = (key: string, test: (row: Out & { locale: "en" | "ar" }) => boolean) => of(key).length === 2 && of(key).every((row) => row.stopped.length === 0 && test(row));
  const stops = (...keys: string[]) => json(of(...keys).map((row) => [row.key, row.stopped]));
  const text = (row: { locale: "en" | "ar" }, en: string, ar: string) => (row.locale === "en" ? en : ar);

  check("the list opens for a Receptionist: Lina, why, and the last contact, with both buttons", every("list", (row) => row.output.includes("Lina") && !row.output.includes("Mona") && row.output.includes(text(row, "Absent 2 times in a row", "غياب مرتين متتاليتين")) && row.output.includes(text(row, "No answer", "لا رد")) && row.output.includes("contact-button.tsx") && row.output.includes("ContactedButton")), stops("list"));
  // UP2 (D-UP2-4): the row says what was tried before, with the note; still never a phone.
  check("no phone is on it or in what it sends; the note of the last contact is", every("list", (row) => !PHONES_LEAK.test(row.output) && row.output.includes("Secretnote")));
  check("a filter that nobody matches says so", every("list homework", (row) => !row.output.includes("Lina") && row.output.includes(text(row, "Nobody on the list matches these filters", "لا أحد في القائمة يطابق هذه التصفية"))));
  check("an Accountant does not open it, and their Dashboard says nothing about it", of("list books").every((row) => row.stopped.some((why) => why.startsWith("redirect"))) && every("dashboard books", (row) => !row.output.includes(ROUTES.centerFollowUp)), stops("list books", "dashboard books"));
  check("the Dashboard says how many", every("dashboard", (row) => row.output.includes(text(row, "1 student to follow up", "طالب واحد يحتاج إلى متابعة")) && row.output.includes(ROUTES.centerFollowUp)), stops("dashboard"));
  check("the window writes contacts only for whoever may", every("layout", (row) => row.output.includes("markContactedAction")) && every("layout books", (row) => !row.output.includes("markContactedAction")), stops("layout", "layout books"));

  check("a closed session has Absent (1), with the one who was absent", every("closed", (row) => row.output.includes(text(row, "Absent (1)", "الغائبون (١)")) && (row.output.match(/"data-contact-row"/g) ?? []).length === 1 && !row.output.includes(text(row, "Tell the students", "إبلاغ الطلاب"))), stops("closed"));
  check("a cancelled one has Tell the students (2)", every("cancelled", (row) => row.output.includes(text(row, "Tell the students (2)", "إبلاغ الطلاب (٢)")) && (row.output.match(/"data-contact-row"/g) ?? []).length === 2 && !row.output.includes(text(row, "Absent (", "الغائبون ("))), stops("cancelled"));
  check("the student's page has Contact, and the history with the note and who wrote it", every("record", (row) => row.output.includes("contact-button.tsx") && row.output.includes("Secretnote") && row.output.includes(text(row, "Contacts", "مرات التواصل"))), stops("record"));
  check("the class's roster has it", every("class", (row) => /"canContact":true/.test(row.output)), stops("class"));
  check("the students' list opens", every("students", (row) => /"canManage":true/.test(row.output)) && read(`${C}/students/student-row.tsx`).includes("<ContactButton"), stops("students"));
  check("Approvals: a button for the student it can call, none for the other", every("approvals", (row) => row.output.includes("Stranger") && (row.output.match(/"place":\{"kind":"request"\}/g) ?? []).length === 1 && !PHONES_LEAK.test(row.output)), stops("approvals"));

  const teaching = of("teacher session", "teacher class", "teacher students", "teacher student", "teacher dashboard", "helper class");
  const leaks = teaching.filter((row) => PHONES_LEAK.test(row.output) || /contact-button|contact-window|loadContactAction|ContactButton|"canContact":true/.test(row.output));
  check("a branch's teacher and their assistant: every page opens, with no phone, no button and nothing to ask with", teaching.length === 12 && teaching.every((row) => row.stopped.length === 0) && leaks.length === 0, `${stops("teacher session", "teacher class", "teacher students", "teacher student", "teacher dashboard", "helper class")} ${leaks.map((row) => row.key).join()}`);
  const outside = [...teaching, ...of("student schedule", "student classes", "student performance", "parent schedule", "parent performance")];
  const notes = outside.filter((row) => /Secretnote|StudentContact|NO_ANSWER/.test(row.output));
  check("the branch's notes are on no page of a teacher, an assistant, a student or a parent", outside.length === 22 && outside.every((row) => row.stopped.length === 0) && notes.length === 0, `${notes.map((row) => row.key).join()} ${stops("student schedule", "student classes", "student performance", "parent schedule", "parent performance")}`);
}

async function big(w: FamilyWorld) {
  console.log("\nA branch of 500 students");
  const [small, large] = [await branch(w, "small"), await branch(w, "big")];
  const fill = async (s: Branch, count: number) => {
    const sessions = [await s.held(-7), await s.held(-3)];
    const ids = Array.from({ length: count }, (_, index) => ({ userId: randomUUID(), id: randomUUID(), code: String(20_000_000 + index) }));
    await prisma.user.createMany({ data: ids.map((row) => ({ id: row.userId, firstName: "Kid", lastName: row.code, email: `${w.run}-${s.at.tag}-${row.code}@kayedu.test` })) });
    await prisma.studentProfile.createMany({ data: ids.map((row) => scopedData(s.at.id, { id: row.id, userId: row.userId, studentCode: row.code, firstName: "Kid", lastName: row.code, phone: PHONE.student })) });
    await prisma.enrollment.createMany({ data: ids.map((row) => scopedData(s.at.id, { classGroupId: s.mine.id, studentProfileId: row.id, status: "ACTIVE" as const, enrolledAt: day(-20), activeSince: day(-20) })) });
    await prisma.sessionAttendee.createMany({ data: sessions.flatMap((session) => ids.map((row) => scopedData(s.at.id, { sessionId: session.id, studentProfileId: row.id, attendanceStatus: "ABSENT" as const, recordedBy: s.owner.id }))) });
  };
  await fill(small, 2);
  await fill(large, 500);
  // A real database has statistics on its rows; these were written a moment ago. Without them it plans as if the tables were empty.
  await prisma.$executeRawUnsafe(`ANALYZE "StudentProfile", "Enrollment", "Session", "SessionAttendee"`);
  const open = (s: Branch, file: string, search: Record<string, string> = {}): PageRequest => ({ file, userId: s.manager.id, search });
  const LIST = `${C}/follow-up/page.tsx`;
  // The first one is thrown away: it also loads the page's code.
  const [, few, many, second, last, dashFew, dashMany] = pageOutputs([open(small, LIST), open(small, LIST), open(large, LIST), open(large, LIST, { page: "2" }), open(large, LIST, { page: "99" }), open(small, `${C}/dashboard/page.tsx`), open(large, `${C}/dashboard/page.tsx`)]) as [Out, Out, Out, Out, Out, Out, Out];
  const rowsOn = (row: Out) => (row.output.match(/"kind":"student"|ContactedButton/g) ? new Set(row.output.match(/"studentProfileId":"[^"]+"/g) ?? []).size : 0);
  check("all 500 are counted, 25 on a page", many.stopped.length === 0 && many.output.includes("500 students to call today") && rowsOn(many) === 25 && rowsOn(second) === 25, json([many.stopped, rowsOn(many), rowsOn(second)]));
  check("a page past the last one is the last one", last.stopped.length === 0 && rowsOn(last) === 25);
  check(`the page asks the database the same few questions for 2 students and for 500 (${few.queries} and ${many.queries})`, few.queries === many.queries && many.queries <= 25, `${few.queries} / ${many.queries}`);
  check(`…and so does the Dashboard (${dashFew.queries} and ${dashMany.queries})`, dashFew.queries === dashMany.queries && dashMany.output.includes("500 students to follow up"), `${dashFew.queries} / ${dashMany.queries}`);
  // The best of three: what the work costs, not what else the machine is doing. The
  // same questions for 2 students cost what the line costs, so that is taken off.
  const best = async (s: Branch) => {
    const times: number[] = [];
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      await followUpRows(prisma, s.scope());
      times.push(performance.now() - started);
    }
    return Math.round(Math.min(...times));
  };
  const [line, whole] = [await best(small), await best(large)];
  check(`the list of 500 is worked out in well under a second (${whole} ms, ${line} of them for 2 students)`, whole - line < 500);
}

// ── 9. How it is put together ───────────────────────────────────────────────

function wiring() {
  console.log("\nHow it is put together");
  const files = ["lib/contact-messages.ts", "lib/contact-words.ts", "lib/db/student-contact.ts", "lib/db/follow-up.ts", "lib/follow-up.ts", "components/student-contact/contact-dialog.tsx", "components/student-contact/contact-window.tsx", "components/student-contact/contact-button.tsx", `${C}/contact-actions.ts`, `${T}/workspaces/contact-actions.ts`].map((path) => ({ path, source: code(path) }));
  const sends = files.filter(({ source }) => /\bfetch\(|sendEmail|notify\(|lib\/email|lib\/phone-code|setInterval|graph\.facebook/.test(source));
  check("the app sends nothing: no request, no email, no notice, no timer", sends.length === 0, sends.map((row) => row.path).join());
  const writes = files.flatMap(({ path, source }) => (source.match(/\.\s*(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/g) ?? []).map(() => path));
  check("one place writes, and only a contact", sameJson(writes, ["lib/db/student-contact.ts"]) && /studentContact\.create\(/.test(code("lib/db/student-contact.ts")), json(writes));
  const facts = code("lib/contact-messages.ts");
  check("a message has no place for money or a note", !/price|amount|piastre|description|studentNote/i.test(facts));
  check("opening WhatsApp marks nothing: the window's link has no action", /href=\{whatsAppMessageUrl\(to\.phone, text\)\}/.test(code("components/student-contact/contact-dialog.tsx")) && !/onClick=[^>]*mark/.test(code("components/student-contact/contact-dialog.tsx")));
  const settings = code(`${C}/contact-actions.ts`);
  check("the right is asked before anything is read or written", settings.indexOf('"student.manage"') > 0 && settings.indexOf('"student.manage"') < settings.indexOf("contactCard(prisma") && settings.indexOf('"student.followUp"') < settings.indexOf("markContacted(prisma"));
  const migration = read("prisma/migrations/20270110090000_add3_follow_up/migration.sql").replace(/^--.*$/gm, "");
  check(
    "the migration gives the right to the Owner, Manager and Receptionist of every existing branch, never over a choice already made, and closes the table to the public roles",
    /INSERT INTO "PermissionGrant"[\s\S]*'student\.followUp'[\s\S]*'BRANCH'[\s\S]*ON CONFLICT \("centerId", "role", "action"\) DO NOTHING/.test(migration) && ["OWNER", "MANAGER", "RECEPTIONIST"].every((role) => migration.includes(`'${role}'`)) && !/'(TEACHER|ACCOUNTANT)'/.test(migration) &&
      migration.includes('ALTER TABLE "StudentContact" ENABLE ROW LEVEL SECURITY') && !/DROP |UPDATE |DELETE FROM/.test(migration.replace(/ON (DELETE|UPDATE)/g, "")),
  );
  check("CI runs this gate", read(".github/workflows/ci.yml").includes("npm run check:follow-up"));
}

try {
  rule();
  messages();
  numbers();
  wiring();
  await withFamilyWorld(prisma, STEM, async (w) => {
    // One part that breaks does not hide the answers of the others.
    for (const part of [list, windowCases, who, workspace, pages, big]) {
      await part(w).catch((error: unknown) => check(`${part.name} ran to its end`, false, error instanceof Error ? (error.stack ?? "") : String(error)));
    }
  });
  await outOfClassesCases(prisma, check);
} catch (error) {
  failures += 1;
  console.error(error);
} finally {
  await closeRealActions();
  await prisma.$disconnect();
}

console.log(failures === 0 ? "\nAll follow-up checks passed." : `\n${failures} follow-up check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
