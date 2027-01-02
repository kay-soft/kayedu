import type { AssessmentType, NotificationKind } from "@prisma/client";

// Relative import on purpose: `npm run check:notifications` exercises this
// module directly, outside the Next.js runtime (the lib/money.ts reasoning).
import { accountTabPath } from "../account-tabs.ts";
import { ROUTES } from "../routes.ts";
import { YEAR_KEY_PATTERN } from "../school-year.ts";

/** Y21 (D-Y21): a billing reminder's `day` — "YYYY-MM-DD", never a name or text (the migration's CHECK holds the same). */
const BILLING_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * **The one declaration of every notice kind (W1, D-W12).** For each kind:
 * which ids its payload carries (ids only — never a name, contact or text,
 * the D-20 rule), who may still see it (`audience`, below), and where opening
 * it leads. The text is next-intl's `Notifications.kinds.<KIND>`, rendered
 * at read time from the ids (`lib/notifications/present.ts`), so a rename
 * shows and nothing personal is copied into the row.
 *
 * `audience` is the read-time access re-check (decision 3):
 *  - `relation` — visible while the reader still reaches the notice's branch
 *    (`resolveCenterRelations`: an active membership or student profile at an
 *    accessible branch). A session notice: the student is enrolled or booked
 *    there, so they hold a profile; once it is deactivated, or the branch is
 *    suspended or deleted, the notice is hidden — never deleted.
 *  - `requester` — the reader's own request (a `Reservation` or a
 *    `SessionBooking`), which "My requests" lists by their own id with no
 *    profile needed (a first request that was declined never made one). It
 *    is visible while the branch itself is accessible, and through a relation
 *    there as well.
 *  - `invitation` (W8b, D-W39) — a PERSONAL workspace's invitation to this
 *    account: visible only while the reader holds a PENDING invitation from
 *    that live workspace (`NotificationReach.invitationCenterIds`). Accepted,
 *    declined or cancelled, it is hidden, never deleted.
 *  - `self` (Y2, D-Y02) — a notice about the reader's own access
 *    (`ACCESS_CHANGED`): always visible to them, above all once they no longer
 *    reach the branch — "you no longer have access" is exactly the notice a
 *    relation re-check would hide. It names the branch and a role, nothing else.
 *  - `platform` (BUG4) — a branch wrote to KayEdu, or KayEdu's own phone codes
 *    are running out (FIX2): visible only while the
 *    reader is a platform admin (`NotificationReach.platformAdmin`), never
 *    through a relation at that branch.
 *  - `child` (ADD2, D-ADD2-1) — a parent, about one record of their child:
 *    visible only while their link opens **that very record**
 *    (`NotificationReach.childRecords`, read through `activeChildLinks` and so
 *    through `opensRecord`, GO3B's one rule). A branch that closes to them
 *    hides its notices; working or studying at the branch opens none. The rest
 *    of the re-check is `hiddenChildNoticeIds` (lib/db/parent-notices.ts).
 *  - `results` (ADD2, D-ADD2-8) — a teacher, about their own homework or exam
 *    that closed, or their own session it was required for (ADD5): visible only
 *    while they may open its results (`NotificationReach.closedNoticeIds`).
 *
 * W8b also lets the two session kinds reach a student through a **linked
 * workspace profile** (`NotificationReach.workspaceCenterIds`). W9 (D-W42):
 * the assessment kinds reach that profile too, through the reader's student
 * centres (`NotificationReach.studentCenterIds`) and the assessment re-check.
 */
export type NotificationAudience = "relation" | "requester" | "invitation" | "self" | "platform" | "child" | "results";

/**
 * Y2 (D-Y02): what an `ACCESS_CHANGED` notice's `access` holds — the person's
 * role at the branch now, or "removed". A closed list (the migration's CHECK
 * holds the same one), never a name or text.
 */
export const ACCESS_CHANGE_VALUES = ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER", "removed"] as const;
export type AccessChangeValue = (typeof ACCESS_CHANGE_VALUES)[number];

/**
 * FIX2 (D-FIX2-7): how much of the day's phone codes is used when KayEdu's
 * admins are told — a `PHONE_CODES_USED` notice's `level`, in percent. A closed
 * list (the migration's CHECK holds the same one).
 */
export const PHONE_CODE_LEVELS = ["50", "80", "100"] as const;
export type PhoneCodeLevel = (typeof PHONE_CODE_LEVELS)[number];

/** ADD6 (D-ADD6-9): how many students a teacher brought in one act — "1" to "999" (the migration's CHECK holds the same). */
const BROUGHT_COUNT_PATTERN = /^[1-9][0-9]{0,2}$/;

type KindSpec = {
  /** The payload's keys — every value an id (a uuid). */
  ids: readonly string[];
  /** ADD6: keys of which a notice carries exactly one — an id as well. */
  oneOfIds?: readonly string[];
  /** Y2: keys whose value is one of a closed list instead of an id. */
  values?: Readonly<Record<string, readonly string[]>>;
  /** Y18: keys whose value matches a fixed pattern instead of an id (a four-digit year — never a name or text). */
  patterns?: Readonly<Record<string, RegExp>>;
  audience: NotificationAudience;
  /** Locale-less deep link (ROUTES). W1's links name a page; an assessment notice names its row. */
  href: (payload: Record<string, string>) => string;
};

export const NOTIFICATION_KINDS = {
  ENROLLMENT_APPROVED: {
    ids: ["reservationId", "classGroupId"],
    audience: "requester",
    // The class's sessions are on the schedule from now on.
    href: () => ROUTES.studentSchedule,
  },
  ENROLLMENT_DECLINED: {
    ids: ["reservationId", "classGroupId"],
    audience: "requester",
    href: () => ROUTES.studentReservations,
  },
  BOOKING_APPROVED: {
    ids: ["bookingId", "sessionId"],
    audience: "requester",
    href: () => `${ROUTES.studentReservations}?tab=bookings`,
  },
  BOOKING_DECLINED: {
    ids: ["bookingId", "sessionId"],
    audience: "requester",
    href: () => `${ROUTES.studentReservations}?tab=bookings`,
  },
  SESSION_CANCELLED: {
    ids: ["sessionId"],
    audience: "relation",
    href: () => ROUTES.studentSchedule,
  },
  SESSION_RESCHEDULED: {
    // The original session (kept, linked) and the one it moved to. AA6
    // (D-AA6-7): the same id twice = the same session, its hours changed.
    ids: ["sessionId", "newSessionId"],
    audience: "relation",
    href: () => ROUTES.studentSchedule,
  },
  // W3b (D-W32): the re-check is `assessmentNoticeHidden`, on top of `relation`.
  ASSESSMENT_PUBLISHED: {
    ids: ["assessmentId"],
    audience: "relation",
    href: (payload) => ROUTES.studentAssessment(payload.assessmentId),
  },
  ASSESSMENT_EXTENDED: {
    ids: ["assessmentId"],
    audience: "relation",
    href: (payload) => ROUTES.studentAssessment(payload.assessmentId),
  },
  ASSESSMENT_OPENS_SOON: {
    ids: ["assessmentId"],
    audience: "relation",
    href: (payload) => ROUTES.studentAssessment(payload.assessmentId),
  },
  ASSESSMENT_DUE_SOON: {
    ids: ["assessmentId"],
    audience: "relation",
    href: (payload) => ROUTES.studentAssessment(payload.assessmentId),
  },
  // W8b (D-W39 item 5): written with the invitation, to the matched account.
  // The hub carries the card with Confirm and Cancel, and stays open while one
  // is pending (it does not skip to a single experience).
  WORKSPACE_INVITATION: {
    ids: ["invitationId"],
    audience: "invitation",
    href: () => ROUTES.selectCenter,
  },
  // Y2 (D-Y02): written with a role change, a (de)activation, a branch grant or
  // its revocation, and a teacher's membership ending — to the person whose
  // access changed. Opens the hub: their experiences as they are now.
  ACCESS_CHANGED: {
    ids: ["centerId"],
    values: { access: ACCESS_CHANGE_VALUES },
    audience: "self",
    href: () => ROUTES.selectCenter,
  },
  // Y18 (D-Y18): computed on read (`syncYearEndNotice`), one per system and
  // year; the reader's own, about their own account grade, so `self`. The
  // read-time re-check (`hiddenYearEndNoticeIds`) hides it once the prompt is
  // no longer owed — decided, a grade changed, the next year reached.
  GRADE_YEAR_END: {
    ids: ["systemId"],
    patterns: { yearKey: YEAR_KEY_PATTERN },
    audience: "self",
    href: () => accountTabPath("study", { section: "study-details" }),
  },
  // Y21 (D-Y21 item 4): KayEdu billing reminders, every one computed on read
  // (`lib/db/billing-notices.ts`) and keyed by its period's `day`. No
  // centerId; `self` — the re-check (`hiddenBillingNoticeIds`) hides one once
  // the period is paid, premium renewed, or the reader no longer an Owner or
  // admin. The admin's: an organization or a premium teacher.
  BILLING_ORG_DUE_SOON: {
    ids: ["organizationId"],
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "self",
    href: (payload) => ROUTES.adminBillingOrganization(payload.organizationId),
  },
  BILLING_ORG_OVERDUE: {
    ids: ["organizationId"],
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "self",
    href: (payload) => ROUTES.adminBillingOrganization(payload.organizationId),
  },
  BILLING_PREMIUM_DUE_SOON: {
    ids: ["userId"],
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "self",
    href: (payload) => ROUTES.adminBillingTeacher(payload.userId),
  },
  BILLING_PREMIUM_OVERDUE: {
    ids: ["userId"],
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "self",
    href: (payload) => ROUTES.adminBillingTeacher(payload.userId),
  },
  // An organization's Owners: the subscription is KayEdu's to collect, so the
  // notice says to contact KayEdu; it opens the Owner's dashboard.
  SUBSCRIPTION_DUE_SOON: {
    ids: ["organizationId"],
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "self",
    href: () => ROUTES.centerDashboard,
  },
  SUBSCRIPTION_OVERDUE: {
    ids: ["organizationId"],
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "self",
    href: () => ROUTES.centerDashboard,
  },
  // The premium teacher: the last premium day; opens Account → Premium.
  PREMIUM_ENDING_SOON: {
    ids: [],
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "self",
    href: () => accountTabPath("premium", { section: "premium" }),
  },
  PREMIUM_ENDED: {
    ids: [],
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "self",
    href: () => accountTabPath("premium", { section: "premium" }),
  },
  // Y22 (D-Y22): a KayEdu announcement that reaches the reader — computed on
  // read (`lib/db/announcements.ts`), one per announcement. No centerId;
  // `self` — the re-check (`hiddenAnnouncementNoticeIds`) hides an unread one
  // once unpublished or no longer for the reader. Opens the inbox, where the
  // whole text is shown.
  PLATFORM_ANNOUNCEMENT: {
    ids: ["announcementId"],
    audience: "self",
    href: () => ROUTES.notifications,
  },
  // Z13 (D-Z13): a sign-up (or a staff member, by hand) linked this account
  // to a branch's record of the reader — the branch is the row's centerId, the
  // payload empty. `self`: about the reader's own account. Opens the hub.
  ACCOUNT_LINKED: {
    ids: [],
    audience: "self",
    href: () => ROUTES.selectCenter,
  },
  // Z13's notice to a branch's OWNERs and MANAGERs. **No longer written or
  // shown since AA1 (D-AA1)** — only the linked person is told. The kind stays
  // for the rows already there, which `HIDDEN_NOTICE_KINDS` hides on read.
  ACCOUNT_LINKED_BRANCH: {
    ids: ["userId"],
    audience: "relation",
    href: () => ROUTES.centerDashboard,
  },
  // AA9 (D-AA9, T8): a parent phone on a child's record linked this account as
  // the child's parent — "You are now <child>'s parent on KayEdu". The child's
  // account name is read at render. Always the reader's own (self).
  FAMILY_AUTO_LINKED: {
    ids: ["studentUserId"],
    audience: "self",
    href: () => ROUTES.parentHome,
  },
  // …and the child, when they have a login: "<parent> is linked to your
  // account as your parent" — the parent's account name, read at render.
  FAMILY_AUTO_LINKED_STUDENT: {
    ids: ["parentUserId"],
    audience: "self",
    href: () => accountTabPath("family", { from: "student" }),
  },
  // GO3B (D-GO3B-3): one more branch opened for a parent who is already linked,
  // by the parent phone on its own record. `centerId` is that branch, and the
  // text names it and no other. Hidden from the parent once it is closed to
  // them again (`hiddenFamilyNoticeIds`).
  FAMILY_BRANCH_OPENED: {
    ids: ["studentUserId"],
    audience: "self",
    href: () => ROUTES.parentHome,
  },
  FAMILY_BRANCH_OPENED_STUDENT: {
    ids: ["parentUserId"],
    audience: "self",
    href: () => accountTabPath("family", { from: "student" }),
  },
  // AA10 (T33, D-AA10): someone joined the teacher's workspace through a
  // registration link — to the workspace's owner, "<name> joined <workspace>
  // through your registration link". The name is the workspace's own record,
  // read at render. The owner's own workspace, so `self` (a workspace is never
  // a relation); it opens the workspace's Students.
  WORKSPACE_JOINED: {
    ids: ["studentProfileId"],
    audience: "self",
    href: () => ROUTES.teacherWorkspaces,
  },
  // AA11 (D-AA11-9): the student's essays are marked and their score is
  // visible to them — written by "Finish grading" when it already is, else
  // computed on read once it is. The re-check is `assessmentNoticeHidden`.
  ASSESSMENT_GRADED: {
    ids: ["assessmentId"],
    audience: "relation",
    href: (payload) => ROUTES.studentAssessment(payload.assessmentId),
  },
  // AA14 (U4, D-AA14-20): the branch changed a teacher's request and waits for
  // their answer. The teacher's own request — they may not teach there yet —
  // so `self`; it opens their Approvals, where the request is on top.
  REQUEST_CHANGES_PROPOSED: {
    ids: ["requestId"],
    audience: "self",
    href: () => ROUTES.teacherApprovals,
  },
  // …and what came of it, to the branch's OWNERs and MANAGERs: the teacher
  // accepted but the time or room had gone, declined, or never answered.
  REQUEST_NEEDS_REVIEW: {
    ids: ["requestId"],
    audience: "relation",
    href: () => ROUTES.centerApprovals,
  },
  REQUEST_TEACHER_DECLINED: {
    ids: ["requestId"],
    audience: "relation",
    href: () => ROUTES.centerApprovals,
  },
  REQUEST_EXPIRED: {
    ids: ["requestId"],
    audience: "relation",
    href: () => ROUTES.centerApprovals,
  },
  // GO2 (D-GO2): the reader's password was reset with a link or a phone code —
  // so they know, if it was not them. Opens Account → Sign-in & security.
  PASSWORD_RESET: {
    ids: [],
    audience: "self",
    href: () => accountTabPath("security", { section: "security" }),
  },
  // …and the phone was taken off the reader's account: someone else confirmed
  // the number, or KayEdu released it. Never says who, nor the number.
  PHONE_REMOVED: {
    ids: [],
    audience: "self",
    href: () => ROUTES.account,
  },
  // GO3 (D-GO3-2): a branch's record holds the reader's own phone — "is this
  // you?". Computed on read (`syncPhoneRecordNotices`), one per record each time
  // the branch writes the number; hidden once it is no longer asked
  // (`hiddenPhoneRecordNoticeIds`). `recordId` is a student profile or a
  // TEACHER membership; the text names the branch and nothing from the record.
  PHONE_RECORD_FOUND: {
    ids: ["recordId"],
    audience: "self",
    href: () => ROUTES.phoneRecords,
  },
  // GO3 (D-GO3-5): the branch took its record off the reader's account ("Wrong
  // person"). `self`: they no longer reach that branch.
  RECORD_UNLINKED: {
    ids: [],
    audience: "self",
    href: () => ROUTES.selectCenter,
  },
  // GO3 (D-GO3-9): a student sent this branch their new number — to its OWNERs
  // and MANAGERs. The number itself is on the student's page only.
  STUDENT_NEW_NUMBER: {
    ids: ["studentProfileId"],
    audience: "relation",
    href: (payload) => ROUTES.centerStudent(payload.studentProfileId),
  },
  // BUG4 (D-BUG4-3): a branch asks KayEdu for a missing catalog entry — to every
  // KayEdu admin, each time it is sent; the entry's names are read at render.
  CATALOG_REQUEST_SENT: {
    ids: ["catalogRequestId"],
    audience: "platform",
    href: () => ROUTES.adminCatalogRequests,
  },
  // …and KayEdu's answer, to the branch's OWNERs, MANAGERs and whoever sent it.
  CATALOG_REQUEST_ADDED: {
    ids: ["catalogRequestId"],
    audience: "relation",
    href: () => ROUTES.centerCatalogRequests,
  },
  CATALOG_REQUEST_REJECTED: {
    ids: ["catalogRequestId"],
    audience: "relation",
    href: () => ROUTES.centerCatalogRequests,
  },
  CATALOG_REQUEST_CHANGES: {
    ids: ["catalogRequestId"],
    audience: "relation",
    href: () => ROUTES.centerCatalogRequests,
  },
  // FIX2 (D-FIX2-7): today's WhatsApp codes passed a mark — to every KayEdu
  // admin, once a day for each mark, written by the code that passed it. A count
  // and nothing else: no number, no account, no branch.
  PHONE_CODES_USED: {
    ids: [],
    values: { level: PHONE_CODE_LEVELS },
    patterns: { day: BILLING_DAY_PATTERN },
    audience: "platform",
    href: () => `${ROUTES.adminPlatform}#phone-codes`,
  },
  // BUG4 (D-BUG4-6): a center's new Owner accepted — to the Owner before them
  // and every other Owner. `userId` is the new Owner; the name is read at
  // render. About the reader's own center, so `self`: the Owner before may be
  // gone from it. What changed for the reader is their own ACCESS_CHANGED.
  OWNER_CHANGED: {
    ids: ["organizationId", "userId"],
    audience: "self",
    href: () => ROUTES.selectCenter,
  },
  // BUG5 (note 31, D-BUG5-9): the branch answered a teacher's request — to the
  // teacher who made it, never when they answered the branch's version
  // themselves. They may not teach there (yet), so `self`. The link finds the
  // tab that lists that request (`ownRequestPlace`).
  REQUEST_APPROVED: {
    ids: ["requestId"],
    audience: "self",
    href: (payload) => ROUTES.teacherRequest(payload.requestId),
  },
  REQUEST_DECLINED: {
    ids: ["requestId"],
    audience: "self",
    href: (payload) => ROUTES.teacherRequest(payload.requestId),
  },
  // BUG5 (note 25, D-BUG5-6): what a teacher did in their own class or session,
  // to the branch's OWNERs and MANAGERs. The names are the branch's own records,
  // read at render. `TEACHER_REGISTERED_STUDENT` is a new student who got no
  // place (the class was full by then): registered, and nothing more.
  TEACHER_ADDED_TO_CLASS: {
    ids: ["teacherUserId", "studentProfileId", "classGroupId"],
    audience: "relation",
    href: (payload) => ROUTES.centerStudent(payload.studentProfileId),
  },
  TEACHER_ADDED_TO_SESSION: {
    ids: ["teacherUserId", "studentProfileId", "sessionId"],
    audience: "relation",
    href: (payload) => ROUTES.centerSession(payload.sessionId),
  },
  TEACHER_REMOVED_FROM_CLASS: {
    ids: ["teacherUserId", "studentProfileId", "classGroupId"],
    audience: "relation",
    href: (payload) => ROUTES.centerStudent(payload.studentProfileId),
  },
  TEACHER_REGISTERED_STUDENT: {
    ids: ["teacherUserId", "studentProfileId"],
    audience: "relation",
    href: (payload) => ROUTES.centerStudent(payload.studentProfileId),
  },
  // …and to the student the teacher took off a class (note 26). Nobody's name.
  CLASS_REMOVED: {
    ids: ["classGroupId"],
    audience: "relation",
    href: () => ROUTES.studentClasses,
  },
  // FIX1 (D-FIX1-3): the hours of a session changed and its online exam did not
  // move — to the exam's own teacher, who opens it. Not one of the students'
  // assessment notices below: a teacher reads it through their own membership.
  EXAM_TIMES_KEPT: {
    ids: ["assessmentId", "sessionId"],
    audience: "relation",
    href: (payload) => ROUTES.teacherAssessment(payload.assessmentId),
  },
  // ADD2 (D-ADD2): a child's day, to the parents whose link opens that record.
  // `studentProfileId` is always that branch's own record of the child. The
  // absence and the notebook open the session — for the notebook, the one the
  // homework was given in; a cancelled or moved session opens the child's page.
  CHILD_ABSENT: {
    ids: ["studentProfileId", "sessionId"],
    audience: "child",
    href: (payload) => ROUTES.parentSession(payload.sessionId, payload.studentProfileId),
  },
  CHILD_NOTEBOOK_NOT_DONE: {
    ids: ["studentProfileId", "homeworkId", "sessionId"],
    audience: "child",
    href: (payload) => ROUTES.parentSession(payload.sessionId, payload.studentProfileId),
  },
  CHILD_HOMEWORK_MISSED: {
    ids: ["studentProfileId", "assessmentId"],
    audience: "child",
    href: (payload) => ofChild(ROUTES.parentAssessment(payload.assessmentId), payload),
  },
  // …never the score: the page shows it, by its own rule.
  CHILD_RESULT_OUT: {
    ids: ["studentProfileId", "assessmentId"],
    audience: "child",
    href: (payload) => ofChild(ROUTES.parentAssessment(payload.assessmentId), payload),
  },
  CHILD_SESSION_CANCELLED: {
    ids: ["studentProfileId", "sessionId"],
    audience: "child",
    href: (payload) => ofChild(ROUTES.parentHome, payload),
  },
  // The same session twice = its hours changed, as for the student.
  CHILD_SESSION_MOVED: {
    ids: ["studentProfileId", "sessionId", "newSessionId"],
    audience: "child",
    href: (payload) => ofChild(ROUTES.parentHome, payload),
  },
  // ADD2 (D-ADD2-8): the teacher's own homework or exam closed. How many did not
  // hand it in is counted at render, by the results page's own rule.
  ASSESSMENT_CLOSED: {
    ids: ["assessmentId"],
    audience: "results",
    href: (payload) => ROUTES.teacherAssessmentResults(payload.assessmentId),
  },
  // ADD5 (D-ADD5-9): a session that homework or an exam was required for has
  // closed — to its teacher, once. The numbers are counted at render.
  REQUIRED_ENTRY_CLOSED: {
    ids: ["sessionId"],
    audience: "results",
    href: (payload) => ROUTES.teacherSession(payload.sessionId),
  },
  // ADD6 (D-ADD6-9): a teacher brought private students of their own to a class
  // or a session at the branch — one notice for one act, with how many.
  TEACHER_BROUGHT_STUDENTS: {
    ids: ["teacherUserId"],
    oneOfIds: ["classGroupId", "sessionId"],
    patterns: { count: BROUGHT_COUNT_PATTERN },
    audience: "relation",
    href: (payload) => (payload.classGroupId ? ROUTES.centerClass(payload.classGroupId) : ROUTES.centerSession(payload.sessionId)),
  },
  // …or by a registration link: once for each link, when the first student joins.
  TEACHER_LINK_USED: {
    ids: ["teacherUserId", "classGroupId"],
    audience: "relation",
    href: (payload) => ROUTES.centerClass(payload.classGroupId),
  },
  // …and the teacher hears of each student who joined through their link.
  STUDENT_JOINED_BY_LINK: {
    ids: ["studentProfileId", "classGroupId"],
    audience: "relation",
    href: (payload) => ROUTES.teacherClass(payload.classGroupId),
  },
  // ADD7 (D-ADD7-12): a session with private students of this teacher's was
  // cancelled or moved. The branch has no number for them, so their teacher tells
  // them: it opens their own list, with the ready messages for that session.
  OWN_STUDENTS_SESSION_CANCELLED: {
    ids: ["sessionId"],
    audience: "relation",
    href: (payload) => ROUTES.teacherPrivateStudents({ tell: payload.sessionId }),
  },
  // The same session twice = its hours changed, as for the student.
  OWN_STUDENTS_SESSION_MOVED: {
    ids: ["sessionId", "newSessionId"],
    audience: "relation",
    href: (payload) => ROUTES.teacherPrivateStudents({ tell: payload.sessionId }),
  },
  // UP2 (D-UP2-2): the branch deactivated students of this teacher's. One of them
  // is named; of several, one class they left. One notice for each teacher.
  STUDENTS_LEFT_BRANCH: {
    ids: [],
    oneOfIds: ["studentProfileId", "classGroupId"],
    audience: "relation",
    href: (payload) => (payload.classGroupId ? ROUTES.teacherClass(payload.classGroupId) : ROUTES.teacherStudents),
  },
} as const satisfies Record<NotificationKind, KindSpec>;

/** A parent page, at the child the notice is about. */
function ofChild(path: string, payload: Record<string, string>): string {
  return `${path}?child=${payload.studentProfileId}`;
}

/** ADD2: every notice to a parent about their child's day — each payload names the record (`studentProfileId`). */
export const CHILD_KINDS = [
  "CHILD_ABSENT",
  "CHILD_NOTEBOOK_NOT_DONE",
  "CHILD_HOMEWORK_MISSED",
  "CHILD_RESULT_OUT",
  "CHILD_SESSION_CANCELLED",
  "CHILD_SESSION_MOVED",
] as const satisfies readonly NotificationKind[];

/** ADD2: the two a parent's bell works out by itself (rule 12: no job), and asks again each time they are read. */
export const CHILD_COMPUTED_KINDS = ["CHILD_HOMEWORK_MISSED", "CHILD_RESULT_OUT"] as const satisfies readonly NotificationKind[];

/** ADD2: …and with them the notebook tick, whose notice hides, while unread, once it is not "Not done". */
export const CHILD_RECHECKED_KINDS = [...CHILD_COMPUTED_KINDS, "CHILD_NOTEBOOK_NOT_DONE"] as const satisfies readonly NotificationKind[];

/** AA14 (U4): the four about a request the branch changed — each names the teacher or the branch and what was asked. */
export const REQUEST_OFFER_KINDS = [
  "REQUEST_CHANGES_PROPOSED",
  "REQUEST_NEEDS_REVIEW",
  "REQUEST_TEACHER_DECLINED",
  "REQUEST_EXPIRED",
] as const satisfies readonly NotificationKind[];

/** BUG5: the branch's answer to a teacher's request. */
export const REQUEST_ANSWER_KINDS = ["REQUEST_APPROVED", "REQUEST_DECLINED"] as const satisfies readonly NotificationKind[];

/** BUG5: what a teacher did in their own class or session, for the branch — each names the teacher and the student. */
export const TEACHER_STUDENT_KINDS = [
  "TEACHER_ADDED_TO_CLASS",
  "TEACHER_ADDED_TO_SESSION",
  "TEACHER_REMOVED_FROM_CLASS",
  "TEACHER_REGISTERED_STUDENT",
] as const satisfies readonly NotificationKind[];

/** ADD2, ADD5: a teacher's own, about something that closed — only `openClosedNoticeIds` opens one. */
export const RESULTS_KINDS = ["ASSESSMENT_CLOSED", "REQUIRED_ENTRY_CLOSED"] as const satisfies readonly NotificationKind[];

/** Y21 (D-Y21): every billing reminder — computed on read, re-checked on read. */
export const BILLING_NOTICE_KINDS = [
  "BILLING_ORG_DUE_SOON",
  "BILLING_ORG_OVERDUE",
  "BILLING_PREMIUM_DUE_SOON",
  "BILLING_PREMIUM_OVERDUE",
  "SUBSCRIPTION_DUE_SOON",
  "SUBSCRIPTION_OVERDUE",
  "PREMIUM_ENDING_SOON",
  "PREMIUM_ENDED",
] as const satisfies readonly NotificationKind[];

export const NOTIFICATION_KIND_LIST = Object.keys(NOTIFICATION_KINDS) as NotificationKind[];

/**
 * AA1 (D-AA1): kinds nothing writes any more, whose old rows no read shows —
 * hidden by `visibleWhere`, never deleted.
 */
export const HIDDEN_NOTICE_KINDS = ["ACCOUNT_LINKED_BRANCH"] as const satisfies readonly NotificationKind[];

/** BUG4: what KayEdu itself is told — a platform admin's, never a relation's. */
export const PLATFORM_KINDS = NOTIFICATION_KIND_LIST.filter((kind) => NOTIFICATION_KINDS[kind].audience === "platform");

/** BUG4: the four about a catalog request — each names the entry asked for, and its branch. */
export const CATALOG_REQUEST_KINDS = [
  "CATALOG_REQUEST_SENT",
  "CATALOG_REQUEST_ADDED",
  "CATALOG_REQUEST_REJECTED",
  "CATALOG_REQUEST_CHANGES",
] as const satisfies readonly NotificationKind[];

/** Y2: the kinds about the reader's own access — always theirs to see. */
export const SELF_KINDS = NOTIFICATION_KIND_LIST.filter((kind) => NOTIFICATION_KINDS[kind].audience === "self");

/** The kinds a reader keeps seeing while the branch is accessible, relation or not. */
export const REQUESTER_KINDS = NOTIFICATION_KIND_LIST.filter(
  (kind) => NOTIFICATION_KINDS[kind].audience === "requester",
);

/** W8b: the session kinds a linked workspace profile reaches (W9: the assessment kinds reach it through `studentCenterIds`). */
export const WORKSPACE_SESSION_KINDS = [
  "SESSION_CANCELLED",
  "SESSION_RESCHEDULED",
] as const satisfies readonly NotificationKind[];

/** Every notice about an exam or homework (W3b, D-W32): only a student at that branch ever sees one. */
export const ASSESSMENT_NOTICE_KINDS = [
  "ASSESSMENT_PUBLISHED",
  "ASSESSMENT_EXTENDED",
  "ASSESSMENT_OPENS_SOON",
  "ASSESSMENT_DUE_SOON",
  // AA11 (D-AA11-9).
  "ASSESSMENT_GRADED",
] as const satisfies readonly NotificationKind[];

/**
 * AA11 (D-AA11-9): how far back a marked score that became visible at the
 * close is still rung on read — the assessment closed at most this long ago.
 */
export const ASSESSMENT_GRADED_LOOKBACK_DAYS = 30;

/** The two computed on read; hidden once the student has a final attempt. */
export const ASSESSMENT_SOON_KINDS = [
  "ASSESSMENT_OPENS_SOON",
  "ASSESSMENT_DUE_SOON",
] as const satisfies readonly NotificationKind[];

export type AssessmentSoonKind = (typeof ASSESSMENT_SOON_KINDS)[number];

/** The one constant behind both "soon" notices (D-W32). */
export const ASSESSMENT_SOON = {
  OPENS_SOON_MINUTES: 60,
  DUE_SOON_HOURS: 24,
} as const;

const MINUTE_MS = 60_000;
const OPENS_SOON_MS = ASSESSMENT_SOON.OPENS_SOON_MINUTES * MINUTE_MS;
const DUE_SOON_MS = ASSESSMENT_SOON.DUE_SOON_HOURS * 60 * MINUTE_MS;

/** The latest moment each "soon" notice reaches, for the query's indexed range (`now` is exclusive). */
export function assessmentSoonBounds(now: Date): { opensBy: Date; dueBy: Date } {
  return {
    opensBy: new Date(now.getTime() + OPENS_SOON_MS),
    dueBy: new Date(now.getTime() + DUE_SOON_MS),
  };
}

/**
 * Which "soon" notice this assessment is due at `now`, if any: an exam still
 * to open within the hour, a homework still to close within a day. The moment
 * itself counts as gone (it has opened, or closed), and the far edge counts as in.
 */
export function assessmentSoonNotice(
  assessment: { type: AssessmentType; windowStart: Date | null; deadline: Date | null },
  now: Date,
): { kind: AssessmentSoonKind; at: Date } | null {
  const at = assessment.type === "EXAM" ? assessment.windowStart : assessment.deadline;
  if (!at) return null;
  const left = at.getTime() - now.getTime();
  if (left <= 0) return null;
  if (assessment.type === "EXAM") return left <= OPENS_SOON_MS ? { kind: "ASSESSMENT_OPENS_SOON", at } : null;
  return left <= DUE_SOON_MS ? { kind: "ASSESSMENT_DUE_SOON", at } : null;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A payload is exactly the kind's ids, each a uuid — the rule the migration's
 * CHECK (`Notification_payload_ids_only_check`) backs up in the database. Y2:
 * a kind may also declare `values` — a key whose value is one of a closed list
 * (`ACCESS_CHANGED`'s `access`); the CHECK allows that one key for that kind.
 */
export function isIdsOnlyPayload(kind: NotificationKind, payload: unknown): payload is Record<string, string> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const spec: KindSpec = NOTIFICATION_KINDS[kind];
  const expected: readonly string[] = spec.ids;
  const oneOf = spec.oneOfIds ?? [];
  const values = spec.values ?? {};
  const patterns = spec.patterns ?? {};
  const entries = Object.entries(payload);
  return (
    entries.length === expected.length + (oneOf.length > 0 ? 1 : 0) + Object.keys(values).length + Object.keys(patterns).length &&
    entries.filter(([key]) => oneOf.includes(key)).length === (oneOf.length > 0 ? 1 : 0) &&
    entries.every(([key, value]) => {
      if (typeof value !== "string") return false;
      if (expected.includes(key) || oneOf.includes(key)) return ID.test(value);
      if (patterns[key]) return patterns[key].test(value);
      return values[key]?.includes(value) ?? false;
    })
  );
}

/** The deep link a stored notice opens (locale-less). */
export function notificationHref(kind: NotificationKind, payload: unknown): string {
  if (!isIdsOnlyPayload(kind, payload)) return ROUTES.studentSchedule;
  const spec: KindSpec = NOTIFICATION_KINDS[kind];
  return spec.href(payload);
}

/**
 * Dedupe keys — one row per (recipient, key), so an event that fires twice
 * writes one notice. A `Reservation` or `SessionBooking` row is reused when
 * the student asks again, so a request's key carries its `requestedAt`: a
 * second real approval is a new notice, a repeated one is not. A session is
 * cancelled once and moved once (it then points at its replacement).
 */
export const dedupeKeys = {
  reservation: (outcome: "approved" | "declined" | "closed", reservationId: string, requestedAt: Date) =>
    `enrollment-${outcome}:${reservationId}:${requestedAt.getTime()}`,
  booking: (outcome: "approved" | "declined" | "closed", bookingId: string, requestedAt: Date) =>
    `booking-${outcome}:${bookingId}:${requestedAt.getTime()}`,
  sessionCancelled: (sessionId: string) => `session-cancelled:${sessionId}`,
  sessionRescheduled: (sessionId: string) => `session-rescheduled:${sessionId}`,
  // AA6: a session's hours can change more than once — one notice per change.
  sessionHoursChanged: (sessionId: string, at: Date) => `session-hours:${sessionId}:${at.getTime()}`,
  // W8b: one notice per invitation row ("Invite again" writes a new row).
  workspaceInvitation: (invitationId: string) => `workspace-invitation:${invitationId}`,
  // Y2: one notice per change — the branch, what access is now, and when.
  accessChanged: (centerId: string, access: string, at: Date) => `access-changed:${centerId}:${access}:${at.getTime()}`,
  // Y18: one notice per education system per school year.
  gradeYearEnd: (systemId: string, yearKey: number) => `grade-year-end:${systemId}:${yearKey}`,
  // Y21: one reminder per subject per period (its `day`).
  billingOrgDueSoon: (organizationId: string, day: string) => `billing-org-due-soon:${organizationId}:${day}`,
  billingOrgOverdue: (organizationId: string, day: string) => `billing-org-overdue:${organizationId}:${day}`,
  billingPremiumDueSoon: (userId: string, day: string) => `billing-premium-due-soon:${userId}:${day}`,
  billingPremiumOverdue: (userId: string, day: string) => `billing-premium-overdue:${userId}:${day}`,
  subscriptionDueSoon: (organizationId: string, day: string) => `subscription-due-soon:${organizationId}:${day}`,
  subscriptionOverdue: (organizationId: string, day: string) => `subscription-overdue:${organizationId}:${day}`,
  premiumEndingSoon: (day: string) => `premium-ending-soon:${day}`,
  premiumEnded: (day: string) => `premium-ended:${day}`,
  // Y22: one notice per announcement per reader.
  platformAnnouncement: (announcementId: string) => `platform-announcement:${announcementId}`,
  // Z13: one notice per link — the branch (or the person) and the moment, so a
  // relink after an unlink is a new notice.
  accountLinked: (centerId: string, at: Date) => `account-linked:${centerId}:${at.getTime()}`,
  accountLinkedBranch: (userId: string, at: Date) => `account-linked-branch:${userId}:${at.getTime()}`,
  // AA9: one notice per link — the other person and the moment it was made.
  familyAutoLinked: (studentUserId: string, at: Date) => `family-auto-linked:${studentUserId}:${at.getTime()}`,
  familyAutoLinkedStudent: (parentUserId: string, at: Date) => `family-auto-linked-student:${parentUserId}:${at.getTime()}`,
  // GO3B: one notice per branch opened for a parent already linked.
  familyBranchOpened: (studentUserId: string, centerId: string, at: Date) => `family-branch-opened:${studentUserId}:${centerId}:${at.getTime()}`,
  familyBranchOpenedStudent: (parentUserId: string, centerId: string, at: Date) => `family-branch-opened-student:${parentUserId}:${centerId}:${at.getTime()}`,
  // GO2: one notice per reset, and one per number taken (unique per reader).
  passwordReset: (at: Date) => `password-reset:${at.getTime()}`,
  phoneRemoved: (at: Date) => `phone-removed:${at.getTime()}`,
  // GO3: one question notice per record per time its branch wrote the number;
  // one per record taken off an account; one per new number sent.
  phoneRecord: (recordId: string, writtenAt: Date | null) => `phone-record:${recordId}:${writtenAt?.getTime() ?? 0}`,
  recordUnlinked: (centerId: string, at: Date) => `record-unlinked:${centerId}:${at.getTime()}`,
  studentNewNumber: (studentProfileId: string, at: Date) => `student-new-number:${studentProfileId}:${at.getTime()}`,
  // AA10: one notice per registration — the joining record and the moment.
  workspaceJoined: (studentProfileId: string, at: Date) => `workspace-joined:${studentProfileId}:${at.getTime()}`,
  // AA14 (U4): one notice per offer — a second version of the same request is a new one.
  requestOffer: (kind: (typeof REQUEST_OFFER_KINDS)[number], requestId: string, counterAt: Date) =>
    `${kind}:${requestId}:${counterAt.getTime()}`,
  // BUG4: one notice per line of the exchange, and one per change of Owner.
  catalogRequest: (step: "sent" | "added" | "rejected" | "changes", requestId: string, at: Date) => `catalog-request-${step}:${requestId}:${at.getTime()}`,
  ownerChanged: (ownerChangeId: string) => `owner-changed:${ownerChangeId}`,
  // FIX2: one per mark per day.
  phoneCodesUsed: (day: string, level: PhoneCodeLevel) => `phone-codes-used:${day}:${level}`,
  // BUG5: one notice per answer; one per add or removal (the same student can
  // leave a class and come back).
  requestAnswered: (outcome: "approved" | "declined", requestId: string, at: Date) => `request-${outcome}:${requestId}:${at.getTime()}`,
  teacherStudent: (kind: (typeof TEACHER_STUDENT_KINDS)[number], studentProfileId: string, placeId: string, at: Date) =>
    `${kind}:${studentProfileId}:${placeId}:${at.getTime()}`,
  // ADD6: one per act, one per link, and one per student who joined through a link.
  teacherBrought: (teacherUserId: string, placeId: string, at: Date) => `teacher-brought:${teacherUserId}:${placeId}:${at.getTime()}`,
  teacherLinkUsed: (linkId: string) => `teacher-link-used:${linkId}`,
  studentJoinedByLink: (studentProfileId: string, classGroupId: string, at: Date) =>
    `student-joined-by-link:${studentProfileId}:${classGroupId}:${at.getTime()}`,
  studentsLeftBranch: (id: string, at: Date) => `students-left-branch:${id}:${at.getTime()}`,
  classRemoved: (enrollmentId: string, at: Date) => `class-removed:${enrollmentId}:${at.getTime()}`,
  // W3b: every assessment key opens with this prefix, which is how deleting an
  // assessment finds its notices. Republishing and each new end time are new notices.
  assessmentPrefix: (assessmentId: string) => `assessment:${assessmentId}:`,
  assessmentPublished: (assessmentId: string, publishedAt: Date) =>
    `assessment:${assessmentId}:published:${publishedAt.getTime()}`,
  assessmentExtended: (assessmentId: string, newEnd: Date) => `assessment:${assessmentId}:extended:${newEnd.getTime()}`,
  assessmentSoon: (assessmentId: string, kind: AssessmentSoonKind, at: Date) =>
    `assessment:${assessmentId}:${kind}:${at.getTime()}`,
  // FIX1: one per change of the session's hours; deleted with the exam, like the rest.
  examTimesKept: (assessmentId: string, at: Date) => `assessment:${assessmentId}:times-kept:${at.getTime()}`,
  // ADD2 (D-ADD2-6): one notice per event for each parent and child, however often it is saved.
  childAbsent: (sessionId: string, studentProfileId: string) => `child-absent:${sessionId}:${studentProfileId}`,
  childNotebook: (homeworkId: string, studentProfileId: string) => `child-notebook:${homeworkId}:${studentProfileId}`,
  childSessionCancelled: (sessionId: string, studentProfileId: string) => `child-session-cancelled:${sessionId}:${studentProfileId}`,
  childSessionMoved: (sessionId: string, studentProfileId: string) => `child-session-moved:${sessionId}:${studentProfileId}`,
  childSessionHours: (sessionId: string, studentProfileId: string, at: Date) => `child-session-hours:${sessionId}:${studentProfileId}:${at.getTime()}`,
  // ADD7: one per session for the teacher whose private students it reaches, and one per change of its hours.
  ownStudentsCancelled: (sessionId: string) => `own-students-cancelled:${sessionId}`,
  ownStudentsMoved: (sessionId: string) => `own-students-moved:${sessionId}`,
  ownStudentsHours: (sessionId: string, at: Date) => `own-students-hours:${sessionId}:${at.getTime()}`,
  childHomeworkMissed: (assessmentId: string, studentProfileId: string) => `assessment:${assessmentId}:child-missed:${studentProfileId}`,
  childResult: (assessmentId: string, studentProfileId: string) => `assessment:${assessmentId}:child-result:${studentProfileId}`,
  // …and one per homework or exam for its teacher.
  assessmentClosed: (assessmentId: string) => `assessment:${assessmentId}:closed`,
  // ADD5: one per session.
  requiredEntryClosed: (sessionId: string) => `required-entry-closed:${sessionId}`,
  // AA11: one per student per assessment — a later correction rings nothing.
  assessmentGraded: (assessmentId: string) => `assessment:${assessmentId}:graded`,
};

/**
 * D-BUG2-9: an `ENROLLMENT_DECLINED` or `BOOKING_DECLINED` notice whose request
 * ended because staff switched the option off — it reads "closed for now", never
 * "declined". Read from the notice's own key, which is written once: the request
 * row is reused when the student asks again, so it cannot say what this one was.
 */
export const isClosedNotice = (notice: { dedupeKey: string }): boolean => /^(enrollment|booking)-closed:/.test(notice.dedupeKey);
