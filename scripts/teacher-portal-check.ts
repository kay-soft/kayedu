/**
 * Teacher portal check — the M7 acceptance gate (docs/03-build-order.md M7
 * "Done when": "a teacher shared by two centers sees a correct combined
 * schedule and earnings, each scoped to that center's own data, with zero
 * cross-center leakage"), joining the shared-teacher no-leak test flagged as
 * outstanding at docs/02-architecture.md §5 since M1.
 *
 * Run with:  npm run check:teacher-portal
 *
 * Exercises the real production functions — `lib/db/teacher-portal.ts` (the
 * module the teacher dashboard/sessions/students pages call),
 * `lib/db/attendance.ts`/`lib/db/payments.ts` (M5), and the tenant-scoping
 * primitives (`lib/db/tenant-scope.ts`) — against two throwaway centers that
 * share one teacher. Needs a reachable database and cleans up after itself.
 */
import { readFileSync } from "node:fs";
import { gatePrisma } from "./lib/gate-db.ts";
import { TEACHER_NAV, TEACHER_WORKSPACE_ONLY_NAV } from "../components/shell/nav.ts";
import { ROUTES } from "../lib/routes.ts";
import { classRequestPayload, readClassRequest, readSessionRequest, requestsAllowed, sessionRequestPayload } from "../lib/teacher-requests.ts";
import { classRequestSchema, sessionRequestSchema, TEACHER_SESSION_TABS, teacherSessionTabSchema, ALL_WORKSPACES_PLACE } from "../lib/validation/teacher.ts";
import { SESSIONS_AROUND, TEACHER_UPCOMING_DAYS } from "../lib/validation/session-list.ts";
import { type BlockScope } from "@prisma/client";
import { scopedData, scopedFindById, scopedWhere } from "../lib/db/tenant-scope.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { recordPayment } from "../lib/db/payments.ts";
import {
  ensureDefaultPaymentMethods,
  listActivePaymentMethods,
} from "../lib/db/payment-methods.ts";
import { teacherCalendarTone } from "../lib/calendar.ts";
import {
  combineTeacherSummaries,
  enrolledInClassWhere,
  enrolledNowCount,
  enrolledWithTeacher,
  sessionAttendanceCounts,
  studentSessionsWithTeacher,
  teacherCenterSummary,
  teacherSessionListWhere,
  teacherStudentProfileIds,
} from "../lib/db/teacher-portal.ts";
import { can } from "../lib/auth/permissions.ts";
import { teacherClassOverview } from "../lib/db/assistant-reads.ts";
import { addDays, startOfUtcDay, weekRangeUtc } from "../lib/scheduling.ts";
import { branchesPopUpCases, sessionCutCases, teacherAddsStudentsCases } from "./lib/bug5-cases.ts";
import { teacherClashCases } from "./lib/fix1-cases.ts";
import { teacherSessionsPageCases } from "./lib/bug8-cases.ts";

const prisma = await gatePrisma();

/** R1 fixture shape: a centre's first active payment method, created on demand. */
const fixtureMethodIds = new Map<string, string>();
async function fixtureMethodId(centerId: string): Promise<string> {
  const cached = fixtureMethodIds.get(centerId);
  if (cached) return cached;
  await ensureDefaultPaymentMethods(prisma, centerId);
  const [method] = await listActivePaymentMethods(prisma, centerId);
  fixtureMethodIds.set(centerId, method.id);
  return method.id;
}

const SLUG_A = "teacher-portal-check-a";
const SLUG_B = "teacher-portal-check-b";
/** Typed so a spread into a Prisma `where` keeps the enum, not `string`. */
const TEACHER_SCOPE: BlockScope = "TEACHER";

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function cleanup() {
  await prisma.center.deleteMany({ where: { slug: { in: [SLUG_A, SLUG_B] } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "teacher-portal-check-" } } });
  // Global catalog rows (M13) don't cascade away with the centers above.
  await prisma.catalogSubject.deleteMany({
    where: { nameEn: { startsWith: "Teacher-Portal-Check" } },
  });
  await prisma.catalogGrade.deleteMany({
    where: { nameEn: { startsWith: "Teacher-Portal-Check" } },
  });
}

async function makeStudent(centerId: string, code: string) {
  const user = await prisma.user.create({
    data: { firstName: "S", lastName: code, locale: "en" },
  });
  const profile = await prisma.studentProfile.create({
    data: scopedData(centerId, { userId: user.id, studentCode: code, firstName: "S", lastName: code }),
  });
  return { user, profile };
}

async function makeSession(
  centerId: string,
  classGroupId: string,
  teacherId: string,
  priceSnapshot: number,
  date: Date,
  startTime: string,
) {
  return prisma.session.create({
    data: scopedData(centerId, {
      classGroupId,
      teacherId,
      date,
      startTime,
      endTime: "18:00",
      priceSnapshot,
    }),
  });
}

async function payFor(
  centerId: string,
  sessionId: string,
  studentProfileId: string,
  actorId: string,
) {
  const attendee = await createAttendance(prisma, {
    centerId,
    sessionId,
    studentProfileId,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: actorId,
  }, { historicalBackfill: true, status: "PRESENT" });
  const methodId = await fixtureMethodId(centerId);
  const result = await prisma.$transaction((tx) =>
    recordPayment(tx, centerId, attendee.id, methodId, actorId, { historicalBackfill: true }),
  );
  if (!result.ok) throw new Error(`recordPayment failed: ${result.error}`);
  return { attendee, payment: result.payment };
}

/**
 * Y9 (D-Y09) — the centre directory and the request forms, static (no
 * database). OLD -> NEW: "the directory lists only for zero-centre teachers"
 * -> every teacher; the forms list every branch the rule lets them ask.
 */
/**
 * Y10 (D-Y10) — the Classes page's two tabs and the schedule requests, static
 * (no database): My classes is for every teacher (no page permission; the nav
 * item carries none), read one branch at a time; My requests only where a
 * branch grants `changeRequest.create`; the class and session pages file the
 * three request types through the teacher's own action, which re-resolves the
 * branch and checks the cell and the trusted flag there.
 */
function checkClassesTabsAndScheduleRequests(): void {
  console.log("\nY10 — Classes tabs, schedule requests (static)");
  const page = readFileSync("app/[locale]/(teacher)/teacher/classes/page.tsx", "utf8");
  const classPage = readFileSync("app/[locale]/(teacher)/teacher/classes/[id]/page.tsx", "utf8");
  const sessionPage = readFileSync("app/[locale]/(teacher)/teacher/sessions/[id]/page.tsx", "utf8");
  const actions = readFileSync("app/[locale]/(teacher)/teacher/classes/schedule-request-actions.ts", "utf8");
  const classesItem = TEACHER_NAV.find((item) => item.href === ROUTES.teacherClasses);
  check(
    "Y10: the Classes page asserts no permission (My classes is every teacher's) and its nav item carries none",
    !/requirePermission\(/.test(page) && classesItem !== undefined && !classesItem.permission,
  );
  check(
    "Y10: My classes reads one branch at a time (teacherClassOverview per branch in view) with a Branch filter",
    /listed\.map\(async \(ctx\)/.test(page) && /teacherClassOverview\(prisma, \{ centerId: ctx\.center\.id/.test(page) && /<BranchFilter/.test(page),
  );
  check(
    "Y10: the My requests tab shows only where a branch in view grants changeRequest.create",
    /ctxCan\(branch, "changeRequest\.create"\)/.test(page) && /granting\.length > 0 && rawParams\.tab === "requests"/.test(page),
  );
  check(
    // AA2 (T52, D-AA2-1), OLD -> NEW approved at AA13 (item 5): the bare flag -> requestsAllowed.
    "Y10: the class page offers End class and per-session Reschedule / Cancel only with the cell and the trusted rule (requestsAllowed)",
    /ctxCan\(ctx, "changeRequest\.create"\) && requestsAllowed\(ctx\.membership\?\.isTrustedTeacher, ctx\.settings\)/.test(classPage) &&
      /kind: "endClass"/.test(classPage) && /kind: "reschedule"/.test(classPage) && /kind: "cancel"/.test(classPage),
  );
  check(
    "Y10: the session page offers Reschedule / Cancel requests under the same gates",
    /ctxCan\(ctx, "changeRequest\.create"\)/.test(sessionPage) && /isTrustedTeacher/.test(sessionPage) && /fileScheduleRequestAction/.test(sessionPage),
  );
  check(
    "Y10: the filing action re-resolves the branch, then checks changeRequest.create and the trusted flag there",
    /teacherBranchContext\(centerId\)/.test(actions) && /ctxCan\(ctx, "changeRequest\.create"\)/.test(actions) && /isTrustedTeacher/.test(actions),
  );
  check(
    "Y10: the teacher never cancels or reschedules directly — no writer is imported by the teacher's actions",
    !/rescheduleSession|cancelSession|updateClassWithSessions|deactivateClass/.test(actions),
  );
}

/**
 * AA5 (T42, T53) — static: "Request a class" on both Classes tabs, and no
 * request path that skips the past-date rule (`newRequestPastRefusal`,
 * `pastRequestRefusal` — their cases are check:approvals').
 */
function checkRequestButtonAndPastDates(): void {
  console.log("\nAA5 — Request a class on the Classes tab; no request for the past (static)");
  const read = (path: string) => readFileSync(path, "utf8");
  const page = read("app/[locale]/(teacher)/teacher/classes/page.tsx");
  check(
    "The Classes page offers Request a class on My classes and on My requests (one action, both headers)",
    (page.match(/action=\{requestAction\}/g) ?? []).length === 2 && (page.match(/<ClassRequestDialog/g) ?? []).length === 1,
  );
  const newRequests = [
    "app/[locale]/(teacher)/teacher/classes/actions.ts",
    "app/[locale]/(teacher)/teacher/sessions/actions.ts",
    "app/[locale]/(teacher)/teacher/centers/actions.ts",
    "lib/db/assistant-requests.ts",
  ];
  const unguarded = newRequests.filter((file) => {
    const source = read(file);
    const guard = source.search(/await newRequestPastRefusal\(/);
    const write = source.search(/changeRequests?\.create\(/);
    return guard === -1 || write === -1 || guard > write;
  });
  check("Every path that files a new class or session request refuses a past date first", unguarded.length === 0, unguarded.join(", "));
  check("Moving a session through a request asks the same rule", /pastRequestRefusal\(/.test(read("lib/db/schedule-requests.ts")));
  // AA14 (U2, D-AA14-6): NEW refusal `outsideBranchHours` — its cases are check:approvals'.
  const outsideHours = newRequests.filter((file) => {
    const source = read(file);
    const guard = source.search(/await requestPlaceRefusal\(/);
    return guard === -1 || guard > source.search(/changeRequests?\.create\(/);
  });
  check(
    "AA14: every such path, and a move, also refuses what falls outside the branch's opening hours before anything is filed",
    outsideHours.length === 0 && /await requestPlaceRefusal\(tx, centerId, next, now\)/.test(read("lib/db/schedule-requests.ts")),
    outsideHours.join(", "),
  );
  check("AA14: the refusal has its own words in both languages", ["en", "ar"].every((locale) => /"outsideBranchHours": "[^"]+"/.test(read(`messages/${locale}.json`))));
  const pickers = [
    "app/[locale]/(teacher)/teacher/classes/class-request-form.tsx",
    "app/[locale]/(teacher)/teacher/sessions/session-request-form.tsx",
    "components/teacher/schedule-request-dialog.tsx",
  ];
  check("Every request form's date picker stops at the branch's today (minIso)", pickers.every((file) => /minIso=\{/.test(read(file))));
  check(
    "AA14 (U3, U4): every one of them shows which rooms are free and how long the teacher has to confirm a change, from the one read",
    // BUG2: the call goes through `useLiveAnswer`, so an answer to an old question is never shown.
    pickers.every((file) => /room-availability"/.test(read(file))) && /useLiveAnswer\([\s\S]*roomAvailabilityAction\b/.test(read("components/teacher/room-availability.tsx")),
  );
  check(
    "Approving a request never backdates: no approval passes `backdate`",
    !/backdate/.test(read("lib/db/approvals.ts")) && !/backdate/.test(read("app/[locale]/(center)/approvals/request-actions.ts")),
  );
}

function checkRequestDirectoryAndForms(): void {
  console.log("\nY9 — the directory for every teacher; the full request forms");
  const read = (path: string) => readFileSync(path, "utf8");
  const directory = read("app/[locale]/(teacher)/teacher/centers/page.tsx");
  check(
    "The directory no longer redirects a teacher who has a branch; it lists every accessible branch for the account",
    !/redirect\(ROUTES\.teacherDashboard\)/.test(directory) && /listRequestBranches\(prisma, session\.user\.id\)/.test(directory),
  );
  const centersItem = TEACHER_NAV.find((item) => item.href === ROUTES.teacherCenters);
  check(
    "The full teacher nav carries the directory, with no permission (a non-member has no cell there); the workspace-only nav keeps it",
    centersItem !== undefined && centersItem.permission === undefined &&
      TEACHER_WORKSPACE_ONLY_NAV.some((item) => item.href === ROUTES.teacherCenters),
  );
  const classesPage = read("app/[locale]/(teacher)/teacher/classes/page.tsx");
  const sessionsPage = read("app/[locale]/(teacher)/teacher/sessions/page.tsx");
  check(
    "The Classes and Sessions request forms add every other branch open to requests (listRequestBranches, canRequest, not a member)",
    [classesPage, sessionsPage].every((page) => /listRequestBranches\(/.test(page) && /branch\.canRequest && !branch\.member/.test(page)),
  );
  const classForm = read("app/[locale]/(teacher)/teacher/classes/class-request-form.tsx");
  const sessionForm = read("app/[locale]/(teacher)/teacher/sessions/session-request-form.tsx");
  const priceField = read("components/teacher/request-price-field.tsx");
  check(
    "The class form proposes rows, a period, a price (RequestPriceField, AA4), joining options and a note — never a room set or a centre cut",
    /WeeklyScheduleRows/.test(classForm) && /ClassPeriodFields/.test(classForm) && /<RequestPriceField/.test(classForm) && /name="proposedPrice"/.test(priceField) &&
      /name="requiresConfirmation"/.test(classForm) && /name="sessionBookingMode"/.test(classForm) && !/maxBookingSeats/.test(classForm) &&
      ![classForm, sessionForm, priceField].some((form) => /name="(roomId|extraRoomIds|centerShareType|shareValue|centerShareValue|price)"/.test(form)),
  );
  // AA4 (T20, T55): the price is required, the split is the server's, a class session shows its class's price.
  const termsAction = read("app/[locale]/(teacher)/teacher/request-terms-action.ts");
  check(
    "AA4: the price field is required and never works the split out itself (no lib/money split or percent in the browser)",
    /\brequired\b/.test(priceField) && /requestTermsAction\(/.test(priceField) && !/splitShare|centerCutError|\/ 100|lib\/money/.test(priceField),
  );
  check(
    "AA4: the preview is answered only where this request could be sent (requestRefusal, or the assistant's requests.manage branches)",
    /getCurrentUser\(\)/.test(termsAction) && /requestRefusal\(await teacherRequestStanding\(prisma, centerId, user\.id\)\)/.test(termsAction) &&
      /scopeBranches\(scope, "requests\.manage"\)/.test(termsAction),
  );
  check("AA4: a session on an existing class shows that class's price, read-only", /classPrice/.test(sessionForm));
  check(
    "A non-member's form shows their contact (name and email read-only, an editable phone)",
    /RequestContactFields/.test(classForm) && /RequestContactFields/.test(sessionForm) &&
      /readOnly/.test(read("components/teacher/request-contact-fields.tsx")) && /name="contactPhone"/.test(read("components/teacher/request-contact-fields.tsx")),
  );
  const full = classRequestSchema.safeParse({
    locale: "en",
    centerId: "c",
    slots: JSON.stringify([{ dayOfWeek: 6, startTime: "16:00", endTime: "18:00" }, { dayOfWeek: 1, startTime: "16:00", endTime: "18:00" }]),
    startDate: "2027-01-02",
    endDate: "2027-03-01",
    proposedPrice: "150",
    educationSystemId: "sys",
    requiresConfirmation: "true",
    sessionBookingMode: "APPROVAL",
    maxBookingSeats: "4",
    contactPhone: "01012345678",
    roomId: "r",
    centerShareValue: "50",
  });
  // BUG2 (D-BUG2-8), OLD -> NEW (listed): a page opened before the change still posts a booking cap.
  check("BUG2: a posted booking cap is dropped, not refused", full.success && !("maxBookingSeats" in full.data.details));
  check(
    "classRequestSchema carries the full proposal (price in piastres, phone normalised) and drops a posted room or cut",
    full.success && full.data.details.slots.length === 2 && full.data.details.proposedPrice === 15_000 &&
      full.data.details.requiresConfirmation === true && full.data.details.sessionBookingMode === "APPROVAL" &&
      full.data.details.contactPhone === "+201012345678" && !("roomId" in full.data.details) && !("centerShareValue" in full.data.details),
    full.success ? JSON.stringify(full.data) : JSON.stringify(full.error.issues),
  );
  const weekly = { locale: "en", centerId: "c", slots: JSON.stringify([{ dayOfWeek: 6, startTime: "16:00", endTime: "18:00" }]) };
  const halfPeriod = classRequestSchema.safeParse({ ...weekly, proposedPrice: "150", educationSystemId: "sys", startDate: "2027-01-02" });
  check("A period is never half given (endDate required once startDate is)", !halfPeriod.success);
  // AA4 (T55, D-AA4-13), OLD -> NEW (listed): "proposedPrice optional" -> "required for NEW_CLASS and one-time NEW_SESSION".
  const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
    result.success ? "" : (result.error?.issues ?? []).map((issue) => issue.message).sort().join();
  const once = { locale: "en", centerId: "c", mode: "oneOff", title: "Revision", date: "2027-01-05", startTime: "10:00", endTime: "11:00" };
  check(
    "AA4: a new class and a one-time session need a price above 0 and an education system (priceRequired, systemRequired)",
    messages(classRequestSchema.safeParse(weekly)) === "priceRequired,systemRequired" &&
      messages(sessionRequestSchema.safeParse(once)) === "priceRequired,systemRequired" &&
      messages(classRequestSchema.safeParse({ ...weekly, educationSystemId: "sys", proposedPrice: "0" })) === "priceRequired" &&
      messages(sessionRequestSchema.safeParse({ ...once, educationSystemId: "sys", proposedPrice: "0" })) === "priceRequired",
  );
  const refusedByBuilder = (build: () => unknown) => {
    try {
      build();
      return false;
    } catch (error) {
      return (error as { error?: string }).error === "priceRequired";
    }
  };
  const blankClass = readClassRequest({ slots: [{ dayOfWeek: 6, startTime: "16:00", endTime: "18:00" }] });
  const blankSession = readSessionRequest({ title: "Revision", date: "2027-01-05", startTime: "10:00", endTime: "11:00" });
  check(
    "AA4: the payload builders refuse a missing price too — and an extra session on a class carries none",
    refusedByBuilder(() => classRequestPayload(blankClass)) && refusedByBuilder(() => sessionRequestPayload(blankSession)) &&
      !refusedByBuilder(() => classRequestPayload({ ...blankClass, proposedPrice: 1 })) &&
      !refusedByBuilder(() => sessionRequestPayload({ ...blankSession, classGroupId: "g" })),
  );
  const oneOff = sessionRequestSchema.safeParse({ ...once, educationSystemId: "sys", proposedPrice: "90" });
  const classSession = sessionRequestSchema.safeParse({ locale: "en", centerId: "c", date: "2027-01-05", startTime: "10:00", endTime: "11:00", classGroupId: "g" });
  check(
    "sessionRequestSchema: a one-time session (title, price) or — a pre-Y9 post with no mode — a session on a class",
    oneOff.success && oneOff.data.details.classGroupId === null && oneOff.data.details.proposedPrice === 9_000 &&
      classSession.success && classSession.data.mode === "class" && classSession.data.details.classGroupId === "g" &&
      classSession.data.details.proposedPrice === null,
  );
}

/**
 * Z9 (D-Z09) — static (no database). BUG8 (note 36, D-BUG8-7), old -> new: the
 * Sessions page opens on the next 6 and the last 3 instead of the Today, Next 30
 * days and Past tabs, and has a date filter and a class filter again. The session page offers
 * "Add exam for this session" beside "Add homework", under the same gate; the
 * nav item reads "Centers profile".
 */
function checkSessionsTabsAndSessionEntries(): void {
  console.log("\nZ9 — Sessions tabs, the session's exam entry, the nav label (static)");
  const read = (path: string) => readFileSync(path, "utf8");
  const page = read("app/[locale]/(teacher)/teacher/sessions/page.tsx");
  check(
    "BUG8 (note 36): two tabs, My sessions and Requested; no tab (or an unknown one) is My sessions; it opens on the next 6 and the last 3; Next 30 days is a rolling 30 days",
    TEACHER_SESSION_TABS.join(",") === "sessions,requested" && teacherSessionTabSchema.parse({}).tab === "sessions" &&
      teacherSessionTabSchema.parse({ tab: "x" }).tab === "sessions" && TEACHER_UPCOMING_DAYS === 30 &&
      SESSIONS_AROUND.next === 6 && SESSIONS_AROUND.past === 3 && SESSIONS_AROUND.cancelled && /size: SESSIONS_AROUND/.test(page),
  );
  // BUG8 (note 36) OLD -> NEW (not protected — a UI filter): "no date, range or
  // status filter" -> "the shared date filter and a class filter; still no status
  // filter and no student search" (Grade and System are AA10's, D-AA10-2).
  check(
    "BUG8: the Sessions page has the shared date filter and a Class filter, kept in the address with the others; still no student search and no status filter",
    !/TypeAheadSearch|TeacherSessionFilters|filters\.status|studentQuery|name="status"/.test(page) &&
      /<SessionDateFilter dates=\{dates\}/.test(page) && /parseSessionDates\(rawParams\)/.test(page) &&
      /const kept = \{ place, class: classId, grade: gradeId, system: systemId \}/.test(page) &&
      /sessionListHref\(ROUTES\.teacherSessions, dates, \{ tab: requested \? "requested" : null, \.\.\.kept \}/.test(page) &&
      /keep=\{\{ \.\.\.kept, \.\.\.sessionDatesValue\(dates\) \}\}/.test(page),
  );
  check(
    "BUG8: a class in the address counts only when it is one of the classes read for this teacher at the places shown",
    /ownClassFilterOptions\(prisma, ctx\.center\.id, ctx\.user\.id\)/.test(page) && /classes\.some\(\(row\) => row\.id === rawParams\.class\) \? rawParams\.class! : null/.test(page),
  );
  // AA10 (T32, D-AA10-2): All lists branch and workspace sessions together — a
  // union of per-place reads, each workspace under its own context.
  const placeFilters = read("components/teacher/session-place-filters.tsx");
  check(
    "AA10: the Sessions list unions the branches in view and the teacher's own workspaces (getWorkspaceContext, per place — never one query across centres)",
    /getTeacherWorkspaceScope\(\)/.test(page) && /listOwnedWorkspaces\(prisma, scope\.user\.id\)/.test(page) &&
      /getWorkspaceContext\(workspace\.id\)/.test(page) && /places\.map\(async \(\{ ctx, workspace \}\)/.test(page) && /scoped\(ctx\)/.test(page) &&
      !/centerId: \{ in:/.test(page),
  );
  check(
    "AA10: Place is All · each branch · My workspaces · each workspace; Grade and System filter it; every value is re-checked against what the teacher holds",
    /name="place"/.test(placeFilters) && /name="grade"/.test(placeFilters) && /name="system"/.test(placeFilters) && /ALL_WORKSPACES_PLACE/.test(placeFilters) &&
      /placeIsBranch = scope\.inView\.some/.test(page) && /placeIsWorkspace = owned\.some/.test(page) &&
      /educationSystemId: systemId/.test(page) && ALL_WORKSPACES_PLACE === "workspaces",
  );
  check(
    "AA10: a workspace row links to the workspace's own session page and carries its colour and the Private tag",
    /ROUTES\.teacherWorkspaceSession\(workspace\.id, row\.id\)/.test(page) && /workspaceStripeClass\(workspace\.color\)/.test(page) && /<WorkspaceDot/.test(page),
  );
  const calendar = read("app/[locale]/(teacher)/teacher/calendar/page.tsx");
  check(
    "AA10: the calendar colours workspace sessions, exams and homework by their workspace (workspaceColor) and lists each in the legend; branch rows keep their tones",
    (calendar.match(/workspaceColor: workspace\.color/g) ?? []).length === 2 && /workspaceLegend=/.test(calendar),
  );
  check(
    // AA10 (T32, D-AA10-2), OLD -> NEW approved at AA13 (item 16): per branch -> per place, workspaces included.
    "Z9, AA10: the Sessions page pages and reads per place — each branch in view and each owned workspace under its own context (union, never one cross-centre query)",
    /<SessionPlaceFilters/.test(page) && /<Pagination/.test(page) && /places\.map\(async \(\{ ctx, workspace \}\)/.test(page) &&
      /scoped\(ctx\)/.test(page) && !/centerId: \{ in:/.test(page),
  );
  check(
    "Z9, BUG8: every list is bounded by the teacher's own history preference (U6); the last sessions are read newest first",
    /const floor = teacherPortalHistoryFloor\(ctx, now\)/.test(page) && /searchLatest\(/.test(page) && /size: SESSIONS_AROUND, floor, timeZone, now/.test(page),
  );
  const linked = read("app/[locale]/(teacher)/teacher/assessments/linked-assessments.tsx");
  check(
    "Z9: the session card offers Add exam for this session only where the teacher may build (resolveAssessmentTeacher) and the class is their own active class",
    /resolveAssessmentTeacher\(/.test(linked) && /findOwnClassForExam\(prisma, teacher, props\.classGroupId\)/.test(linked) &&
      /type=EXAM&\$\{branch\}&class=.*&session=/.test(linked),
  );
  const sessionPage = read("app/[locale]/(teacher)/teacher/sessions/[id]/page.tsx");
  check(
    "Z9: the session page keeps its note (the description, the branch's edit deadline) and the exams-and-homework card",
    /<SessionDescriptionForm/.test(sessionPage) && /teacherEditDeadlineHours/.test(sessionPage) && /<LinkedAssessments/.test(sessionPage),
  );
  const en = JSON.parse(read("messages/en.json"));
  const ar = JSON.parse(read("messages/ar.json"));
  const profileItem = TEACHER_NAV.find((item) => item.href === ROUTES.teacherProfile);
  check(
    "Z9: the teacher nav's Profile item reads Centers profile / ملف المراكز (same route)",
    profileItem?.labelKey === "profile" && en.Nav.profile === "Centers profile" && ar.Nav.profile === "ملف المراكز",
  );
  check(
    // BUG8 (D-BUG8-7): a quick choice of the date filter now, with the same words.
    "AA2 (T30), BUG8: the date filter's quick choice reads Next 30 days / الثلاثون يومًا القادمة",
    en.SessionList.presets.next30 === "Next 30 days" && ar.SessionList.presets.next30 === "الثلاثون يومًا القادمة",
  );
  const studentsPage = read("app/[locale]/(teacher)/teacher/students/page.tsx");
  check(
    "AA2 (T39): the Students filters are the shared ListFilters (Branch, Grade, Class), and a workspace's students are searched on their own record only",
    /<ListFilters/.test(read("app/[locale]/(teacher)/teacher/students/student-filters.tsx")) &&
      // AA14 (U1): the one search's own option — the account behind a workspace profile is never searched.
      /enrolledInClassWhere\(/.test(studentsPage) && /options: \{ account: !workspace, email: false \}/.test(studentsPage),
  );
  const approvalsPage = read("app/[locale]/(teacher)/teacher/approvals/page.tsx");
  const ownRequests = read("app/[locale]/(teacher)/teacher/approvals/own-requests.tsx");
  check(
    "AA2 (T54): Approvals lists the teacher's own pending requests, withdrawn by the Y10 action with its confirmation",
    /<OwnPendingRequests teacherUserId=\{scope\.user\.id\}/.test(approvalsPage) && /WithdrawRequestButton/.test(ownRequests) && /withdrawRequestAction/.test(ownRequests),
  );
  check(
    "AA14 (U4): …and answers the branch's changes there — \"You asked / The branch offers\", Accept and Decline",
    /<OfferAnswer/.test(ownRequests) && /<RequestOfferDiff/.test(read("components/teacher/offer-answer.tsx")) &&
      /acceptOfferAction/.test(read("components/teacher/offer-answer.tsx")) && /declineOfferAction/.test(read("components/teacher/offer-answer.tsx")),
  );
  const open = { openToTeacherRequests: true };
  const closed = { openToTeacherRequests: false };
  check(
    "AA2 (T52): a branch's own teacher may send requests while it is open to any teacher, whatever their switch; with that off the switch decides; no membership is never enough",
    requestsAllowed(false, open) && requestsAllowed(true, open) && requestsAllowed(false, null) &&
      requestsAllowed(true, closed) && !requestsAllowed(false, closed) && !requestsAllowed(undefined, open),
  );
}

async function main() {
  checkSessionsTabsAndSessionEntries();
  checkRequestDirectoryAndForms();
  checkClassesTabsAndScheduleRequests();
  checkRequestButtonAndPastDates();
  await cleanup();
  sessionCutCases(check);
  branchesPopUpCases(check);
  await teacherAddsStudentsCases(prisma, check);
  await teacherClashCases(prisma, check);
  await teacherSessionsPageCases(prisma, check);

  // The seeded baseline a fresh center's TEACHER matrix rows carry
  // (docs/03-build-order.md M12's backfill) — passed explicitly here so this
  // stays a database-free resolution-logic check, the matrix's own DB-backed
  // behavior is `check:permissions`'s job.
  const TEACHER_BASELINE_GRANTS = {
    "analytics.own.view": true,
    "changeRequest.create": true,
    "student.block": true,
  } as const;

  console.log("Permission map (no database needed)");
  check(
    "TEACHER cannot view center.profit.view — M7 must not widen this",
    !can("TEACHER", "center.profit.view"),
  );
  check(
    "TEACHER's profit-view ceiling holds even against a stray grant (M12)",
    !can("TEACHER", "center.profit.view", { "center.profit.view": true }),
  );
  check(
    "TEACHER cannot view analytics.center.view — center-wide analytics stays center-staff only",
    !can("TEACHER", "analytics.center.view"),
  );
  check(
    "TEACHER keeps its baseline: analytics.own.view, changeRequest.create, student.block",
    can("TEACHER", "analytics.own.view", TEACHER_BASELINE_GRANTS) &&
      can("TEACHER", "changeRequest.create", TEACHER_BASELINE_GRANTS) &&
      can("TEACHER", "student.block", TEACHER_BASELINE_GRANTS),
  );

  console.log("\nDatabase-backed checks");

  const centerA = await prisma.center.create({
    data: { slug: SLUG_A, name: "Teacher Portal A", organization: { create: { name: "Teacher Portal A" } } },
  });
  const centerB = await prisma.center.create({
    data: { slug: SLUG_B, name: "Teacher Portal B", organization: { create: { name: "Teacher Portal B" } } },
  });

  // One teacher, shared by both centers — the flagship scenario.
  const teacher = await prisma.user.create({
    data: { firstName: "T", lastName: "Shared", email: "teacher-portal-check-teacher@kayedu.test", locale: "en" },
  });
  await prisma.membership.create({
    data: scopedData(centerA.id, { userId: teacher.id, role: "TEACHER", firstName: "T", lastName: "Shared", joinedAt: new Date() }),
  });
  await prisma.membership.create({
    data: scopedData(centerB.id, { userId: teacher.id, role: "TEACHER", firstName: "T", lastName: "Shared", joinedAt: new Date() }),
  });

  // Global catalog rows (M13) — no centerId; ClassGroup references them directly.
  const subjectA = await prisma.catalogSubject.create({
    data: { nameAr: "Teacher-Portal-Check Math", nameEn: "Teacher-Portal-Check Math" },
  });
  const gradeA = await prisma.catalogGrade.create({
    data: { nameAr: "Teacher-Portal-Check Grade 10", nameEn: "Teacher-Portal-Check Grade 10" },
  });
  const subjectB = await prisma.catalogSubject.create({
    data: { nameAr: "Teacher-Portal-Check Physics", nameEn: "Teacher-Portal-Check Physics" },
  });

  const classA = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacher.id,
      subjectId: subjectA.id,
      gradeId: gradeA.id,
      price: 10_000, // 100 EGP
      centerShareType: "FIXED",
      centerShareValue: 1_000, // 10 EGP
    }),
  });
  const classB = await prisma.classGroup.create({
    data: scopedData(centerB.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), // R4 fixture shape: a class period is required
      teacherId: teacher.id,
      subjectId: subjectB.id,
      price: 20_000, // 200 EGP
      centerShareType: "PERCENTAGE",
      centerShareValue: 25,
    }),
  });

  const studentA1 = await makeStudent(centerA.id, "TPA001");
  const studentA2 = await makeStudent(centerA.id, "TPA002");
  const studentB1 = await makeStudent(centerB.id, "TPB001");
  const studentB2 = await makeStudent(centerB.id, "TPB002");

  const today = startOfUtcDay(new Date());
  const week = weekRangeUtc(new Date());

  // Center A: two sessions today, one paid attendee each.
  const sessionA1 = await makeSession(centerA.id, classA.id, teacher.id, 10_000, today, "10:00");
  const sessionA2 = await makeSession(centerA.id, classA.id, teacher.id, 10_000, today, "14:00");
  const { payment: paymentA1 } = await payFor(centerA.id, sessionA1.id, studentA1.profile.id, teacher.id);
  const { payment: paymentA2 } = await payFor(centerA.id, sessionA2.id, studentA2.profile.id, teacher.id);

  // Center B: one session today, one paid attendee — deliberately different
  // money shape (percentage cut) so a mixed-up split would be caught too.
  const sessionB1 = await makeSession(centerB.id, classB.id, teacher.id, 20_000, today, "11:00");
  const { payment: paymentB1 } = await payFor(centerB.id, sessionB1.id, studentB1.profile.id, teacher.id);
  await createAttendance(prisma, {
    centerId: centerB.id,
    sessionId: sessionB1.id,
    studentProfileId: studentB2.profile.id,
    enrollmentId: null,
    isDropIn: true,
    recordedBy: teacher.id,
  }, { historicalBackfill: true, status: "ABSENT" });

  // ── 0. Enrolled now and the Class filter (AA2, T31, T39) ─────────────────
  // A1 came and is enrolled; A2 came but was removed; A3 is enrolled and has
  // never come; A4 is enrolled in a class that ended yesterday only.
  const studentA3 = await makeStudent(centerA.id, "TPA003");
  const studentA4 = await makeStudent(centerA.id, "TPA004");
  const endedClass = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"),
      endDate: addDays(today, -1),
      teacherId: teacher.id,
      subjectId: subjectA.id,
      price: 10_000,
      centerShareType: "FIXED",
      centerShareValue: 1_000,
    }),
  });
  const secondClass = await prisma.classGroup.create({
    data: scopedData(centerA.id, {
      startDate: new Date("2026-01-01"),
      endDate: today,
      teacherId: teacher.id,
      subjectId: subjectA.id,
      price: 10_000,
      centerShareType: "FIXED",
      centerShareValue: 1_000,
    }),
  });
  const enrol = (centerId: string, studentProfileId: string, classGroupId: string, status: "ACTIVE" | "REMOVED" = "ACTIVE") =>
    prisma.enrollment.create({ data: scopedData(centerId, { studentProfileId, classGroupId, status }) });
  const aa2Enrolments = [
    await enrol(centerA.id, studentA1.profile.id, classA.id),
    await enrol(centerA.id, studentA1.profile.id, secondClass.id),
    await enrol(centerA.id, studentA2.profile.id, classA.id, "REMOVED"),
    await enrol(centerA.id, studentA3.profile.id, classA.id),
    await enrol(centerA.id, studentA4.profile.id, endedClass.id),
    await enrol(centerB.id, studentB1.profile.id, classB.id),
  ];
  check(
    "AA2: enrolled now counts each student once (two classes = one), never a removed enrolment or an ended class; a class ending today still counts",
    (await enrolledNowCount(prisma, centerA.id, teacher.id, today)) === 2,
  );
  check("AA2: …and each branch counts its own students only", (await enrolledNowCount(prisma, centerB.id, teacher.id, today)) === 1);
  check("AA2: …and only this teacher's classes", (await enrolledNowCount(prisma, centerA.id, studentA1.user.id, today)) === 0);
  await prisma.classGroup.update({ where: { id: secondClass.id }, data: { active: false } });
  check("AA2: …a deactivated class adds nobody", (await enrolledNowCount(prisma, centerA.id, teacher.id, today)) === 2);
  const inClassA = await prisma.studentProfile.findMany({
    where: scopedWhere(centerA.id, enrolledInClassWhere(centerA.id, classA.id)),
    select: { studentCode: true },
    orderBy: { studentCode: "asc" },
  });
  check(
    "AA2: the Class filter lists exactly the ACTIVE enrolments of that class — with who has not come yet, without who was removed",
    inClassA.map((row) => row.studentCode).join(",") === "TPA001,TPA003",
    JSON.stringify(inClassA),
  );
  check(
    "AA2: the Class filter never crosses a branch",
    (await prisma.studentProfile.count({ where: scopedWhere(centerB.id, enrolledInClassWhere(centerB.id, classA.id)) })) === 0,
  );
  check(
    "AA2: a student's page opens before their first session only while they are enrolled with this teacher",
    (await enrolledWithTeacher(prisma, centerA.id, teacher.id, studentA3.profile.id)) &&
      !(await enrolledWithTeacher(prisma, centerA.id, teacher.id, studentA2.profile.id)) &&
      !(await enrolledWithTeacher(prisma, centerB.id, teacher.id, studentA3.profile.id)),
  );
  // AA2's enrolments and its two extra classes are taken away again (AA-FINAL):
  // the checks below were written for a world with no enrolment and one class
  // per branch — the student search would match a student enrolled in the
  // class, and My classes would list the extra classes.
  await prisma.enrollment.deleteMany({ where: { id: { in: aa2Enrolments.map((row) => row.id) } } });
  await prisma.classGroup.deleteMany({ where: { id: { in: [secondClass.id, endedClass.id] } } });

  // ── 1. Per-center session queries never cross ────────────────────────────
  const sessionsA = await prisma.session.findMany({
    where: scopedWhere(centerA.id, teacherSessionListWhere({ teacherId: teacher.id, from: today, to: week.end })),
  });
  const sessionsB = await prisma.session.findMany({
    where: scopedWhere(centerB.id, teacherSessionListWhere({ teacherId: teacher.id, from: today, to: week.end })),
  });
  check(
    "Center A's teacher session query returns exactly A's 2 sessions",
    sessionsA.length === 2 && sessionsA.every((s) => s.centerId === centerA.id),
    JSON.stringify(sessionsA.map((s) => s.id)),
  );
  check(
    "Center B's teacher session query returns exactly B's 1 session — none of A's",
    sessionsB.length === 1 && sessionsB[0].centerId === centerB.id,
    JSON.stringify(sessionsB.map((s) => s.id)),
  );

  const gradeFiltered = await prisma.session.findMany({
    where: scopedWhere(
      centerA.id,
      teacherSessionListWhere({ teacherId: teacher.id, from: today, to: week.end, gradeId: gradeA.id }),
    ),
  });
  check("Grade filter narrows Center A's session list correctly", gradeFiltered.length === 2);

  const studentFiltered = await prisma.session.findMany({
    where: scopedWhere(
      centerA.id,
      teacherSessionListWhere({ teacherId: teacher.id, from: today, to: week.end, studentQuery: "TPA001" }),
    ),
  });
  check(
    "Student search narrows to the one session studentA1 attended",
    studentFiltered.length === 1 && studentFiltered[0].id === sessionA1.id,
    JSON.stringify(studentFiltered.map((s) => s.id)),
  );

  // ── 2. Per-center dashboard summaries, and their union ───────────────────
  const summaryA = await teacherCenterSummary(prisma, centerA.id, teacher.id, today, week, {
    from: week.start,
    to: week.end,
  });
  const summaryB = await teacherCenterSummary(prisma, centerB.id, teacher.id, today, week, {
    from: week.start,
    to: week.end,
  });
  check(
    "Center A's summary sees exactly its own 2 sessions today and 2 payments — nothing from B",
    summaryA.sessionsToday === 2 &&
      summaryA.earnings.paymentCount === 2 &&
      summaryA.earnings.teacherShare === paymentA1.teacherShareSnapshot + paymentA2.teacherShareSnapshot,
    JSON.stringify(summaryA),
  );
  check(
    "Center B's summary sees exactly its own 1 session today and 1 payment — nothing from A",
    summaryB.sessionsToday === 1 &&
      summaryB.earnings.paymentCount === 1 &&
      summaryB.earnings.teacherShare === paymentB1.teacherShareSnapshot,
    JSON.stringify(summaryB),
  );

  const combined = combineTeacherSummaries([summaryA, summaryB]);
  check(
    "The combined dashboard total is exactly the union of both centers' independently-scoped summaries",
    combined.centerCount === 2 &&
      combined.sessionsToday === summaryA.sessionsToday + summaryB.sessionsToday &&
      combined.teacherShare === summaryA.earnings.teacherShare + summaryB.earnings.teacherShare,
    JSON.stringify(combined),
  );

  // ── 2b. U6: the teacher's own history preference ───────────────────────
  // No floor (0 = all history, the default) reads exactly what the summary
  // above read; a floor after every fixture hides them — the clamp, not the
  // fixtures, is what changes. The portal never takes a centre window.
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const unlimited = await teacherCenterSummary(prisma, centerA.id, teacher.id, today, week, { from: week.start, to: week.end }, null);
  const floored = await teacherCenterSummary(prisma, centerA.id, teacher.id, today, week, { from: week.start, to: week.end }, tomorrow);
  check(
    "U6: with no history floor the dashboard summary is unchanged; a floor past the fixtures drops their week count and earnings",
    JSON.stringify(unlimited) === JSON.stringify(summaryA) &&
      floored.earnings.paymentCount === 0 &&
      floored.sessionsThisWeek < summaryA.sessionsThisWeek,
    JSON.stringify({ unlimited, floored }),
  );
  check(
    "U6: the roster and a student's history honour the floor, and are whole without one",
    (await teacherStudentProfileIds(prisma, centerA.id, teacher.id, null)).length === 2 &&
      (await teacherStudentProfileIds(prisma, centerA.id, teacher.id, tomorrow)).length === 0 &&
      (await studentSessionsWithTeacher(prisma, centerA.id, teacher.id, studentA1.profile.id, tomorrow)).length === 0,
  );

  // ── 3. Student rosters and per-student history never cross ──────────────
  const rosterA = await teacherStudentProfileIds(prisma, centerA.id, teacher.id);
  const rosterB = await teacherStudentProfileIds(prisma, centerB.id, teacher.id);
  check(
    "Center A's teacher roster is exactly studentA1 + studentA2 — never B's students",
    rosterA.length === 2 &&
      rosterA.includes(studentA1.profile.id) &&
      rosterA.includes(studentA2.profile.id),
    JSON.stringify(rosterA),
  );
  check(
    "Center B's teacher roster is exactly studentB1 + studentB2 — never A's students",
    rosterB.length === 2 &&
      rosterB.includes(studentB1.profile.id) &&
      rosterB.includes(studentB2.profile.id),
    JSON.stringify(rosterB),
  );

  const historyA1 = await studentSessionsWithTeacher(prisma, centerA.id, teacher.id, studentA1.profile.id);
  check(
    "studentA1's history with this teacher is exactly their 1 session at Center A",
    historyA1.length === 1 && historyA1[0].session.id === sessionA1.id,
    JSON.stringify(historyA1.map((row) => row.session.id)),
  );

  // A center-B lookup of a center-A student id must resolve to nothing.
  const crossCenterStudentLookup = await scopedFindById(
    prisma.studentProfile,
    centerB.id,
    studentA1.profile.id,
  );
  check(
    "Center B cannot resolve Center A's StudentProfile by id",
    crossCenterStudentLookup === null,
  );

  // ── 4. Cross-center-by-ID isolation on the money/session rows themselves ─
  check(
    "Center B cannot resolve Center A's Session by id",
    (await scopedFindById(prisma.session, centerB.id, sessionA1.id)) === null,
  );
  check(
    "Center A cannot resolve Center B's Session by id",
    (await scopedFindById(prisma.session, centerA.id, sessionB1.id)) === null,
  );
  check(
    "Center B cannot resolve Center A's Payment by id",
    (await scopedFindById(prisma.payment, centerB.id, paymentA1.id)) === null,
  );

  // ── 5. StudentBlock scope TEACHER stays per-center (regression, M3) ──────
  const block = await prisma.studentBlock.create({
    data: scopedData(centerA.id, {
      scope: TEACHER_SCOPE,
      refId: teacher.id,
      blockedUserId: studentA1.user.id,
    }),
  });
  const blockedAtA =
    (await prisma.studentBlock.count({
      where: scopedWhere(centerA.id, { scope: TEACHER_SCOPE, refId: teacher.id, blockedUserId: studentA1.user.id }),
    })) > 0;
  const blockedAtB =
    (await prisma.studentBlock.count({
      where: scopedWhere(centerB.id, { scope: TEACHER_SCOPE, refId: teacher.id, blockedUserId: studentA1.user.id }),
    })) > 0;
  check(
    "A block at Center A blocks the student there",
    blockedAtA,
  );
  check(
    "The same shared teacher blocking a student at Center A has NOT blocked them at Center B",
    !blockedAtB,
  );
  check(
    "Center B cannot resolve Center A's StudentBlock by id",
    (await scopedFindById(prisma.studentBlock, centerB.id, block.id)) === null,
  );

  // ── 6. ChangeRequest write path is centerId-isolated (M7) ────────────────
  const requestA = await prisma.changeRequest.create({
    data: scopedData(centerA.id, {
      type: "NEW_CLASS",
      requestedBy: teacher.id,
      payload: { subjectId: subjectA.id, dayOfWeek: 1, startTime: "16:00", endTime: "18:00" },
      status: "PENDING",
    }),
  });
  check(
    "Center B cannot resolve Center A's ChangeRequest by id",
    (await scopedFindById(prisma.changeRequest, centerB.id, requestA.id)) === null,
  );
  const listA = await prisma.changeRequest.findMany({
    where: scopedWhere(centerA.id, { requestedBy: teacher.id }),
  });
  const listB = await prisma.changeRequest.findMany({
    where: scopedWhere(centerB.id, { requestedBy: teacher.id }),
  });
  check(
    "The same teacher's ChangeRequest list at Center A is not visible from Center B's scope",
    listA.length === 1 && listB.length === 0,
    JSON.stringify({ listA: listA.length, listB: listB.length }),
  );

  // ── U7: the calendar's day list — present / late / absent per session ──
  await createAttendance(prisma, {
    centerId: centerA.id,
    sessionId: sessionA1.id,
    studentProfileId: studentA2.profile.id,
    enrollmentId: null,
    isDropIn: false,
    recordedBy: teacher.id,
  }, { historicalBackfill: true, status: "ABSENT" });
  const countsOf = async (centerId: string, sessionId: string, closedAt: Date | null) =>
    (await sessionAttendanceCounts(prisma, centerId, [{ id: sessionId, closedAt }])).get(sessionId);
  const liveA1 = await countsOf(centerA.id, sessionA1.id, null);
  const closedA1 = await countsOf(centerA.id, sessionA1.id, new Date());
  check(
    "U7: the calendar counts an enrolled absence only once the session is closed (live = not arrived)",
    liveA1?.present === 1 && liveA1.absent === 0 && closedA1?.present === 1 && closedA1.absent === 1,
    JSON.stringify({ liveA1, closedA1 }),
  );
  const closedB1 = await countsOf(centerB.id, sessionB1.id, new Date());
  check(
    "U7: a drop-in who never came is never counted absent (T5)",
    closedB1?.present === 1 && closedB1.absent === 0,
    JSON.stringify(closedB1),
  );
  const foreign = await countsOf(centerA.id, sessionB1.id, new Date());
  check(
    "U7: counts are centerId-scoped — Center A's read of Center B's session counts nothing",
    foreign?.present === 0 && foreign.late === 0 && foreign.absent === 0,
    JSON.stringify(foreign),
  );
  check(
    "U7: a teacher's calendar tone is Held once closed, Cancelled, else Upcoming",
    teacherCalendarTone({ status: "SCHEDULED", closedAt: new Date() }) === "held" &&
      teacherCalendarTone({ status: "CANCELLED", closedAt: null }) === "cancelled" &&
      teacherCalendarTone({ status: "SCHEDULED", closedAt: null }) === "upcoming",
  );

  // Y10 (D-Y10): "My classes" — one read per branch, each scoped to its own
  // classes, unioned in memory under All branches (rule 1).
  console.log("\nY10 — My classes: branch-scoped per branch, unioned under All branches");
  const overviewA = await teacherClassOverview(prisma, { centerId: centerA.id, teacherUserId: teacher.id, today });
  const overviewB = await teacherClassOverview(prisma, { centerId: centerB.id, teacherUserId: teacher.id, today });
  check(
    "Y10: Center A's My classes read lists only Center A's class; Center B's only Center B's",
    overviewA.length === 1 && overviewA[0].id === classA.id && overviewB.length === 1 && overviewB[0].id === classB.id,
    JSON.stringify({ a: overviewA.map((row) => row.id), b: overviewB.map((row) => row.id) }),
  );
  const union = [...overviewA, ...overviewB];
  check(
    "Y10: under All branches the union holds both classes once each",
    union.length === 2 && new Set(union.map((row) => row.id)).size === 2,
  );
  check(
    "Y10: each class's next session is one of its own (never another class's or branch's)",
    union.every((row) => row.nextSession === null || row.nextSession.classGroupId === row.id),
    JSON.stringify(union.map((row) => ({ id: row.id, next: row.nextSession }))),
  );
  const strangerOverview = await teacherClassOverview(prisma, { centerId: centerA.id, teacherUserId: studentA1.user.id, today });
  check("Y10: another user's My classes at Center A is empty (the class is pinned to its teacher)", strangerOverview.length === 0);
  check(
    "Y10: the My classes rows carry names, schedule, period, a student count and the next session — no phone or email key",
    union.every((row) => !("phone" in row) && !("email" in row) && "_count" in row && "schedules" in row && "nextSession" in row),
  );
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
    if (failures > 0) {
      console.error(`\n${failures} teacher-portal check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll teacher-portal checks passed.");
  });
