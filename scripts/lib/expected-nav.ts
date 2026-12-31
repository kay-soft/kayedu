/**
 * What each centre role is MEANT to see in the centre nav (labelKeys, in
 * order) on a branch with the provisioning baseline — hand-written, NOT
 * derived from `CENTER_NAV`, the same oracle discipline as the teacher list
 * below. One constant for `check:permissions`, `seed:verify` and
 * `e2e/navigation.spec.ts` (Y13: they each kept a copy until then).
 * Y13 (D-Y13): + "workbooks" (`workbook.view`) for all four, after Settlements.
 * Z7 (D-Z07): + "codes" (`workbook.view`) for all four, after Workbooks.
 * BUG10 (D-BUG10-1): + "schedule" (`session.view`) just above Sessions, for
 * every role that has Sessions.
 * ADD3 (D-ADD3-1; OLD -> NEW allowed by the prompt): + "followUp" (`student.followUp`) just after Students, for
 * Owner, Manager and Receptionist.
 */
export const EXPECTED_CENTER_NAV = {
  OWNER: ["dashboard", "reception", "schedule", "sessions", "approvals", "classes", "students", "followUp", "teachers", "analytics", "expenses", "refunds", "settlements", "workbooks", "codes", "audit", "settings"],
  MANAGER: ["dashboard", "reception", "schedule", "sessions", "approvals", "classes", "students", "followUp", "teachers", "analytics", "expenses", "refunds", "settlements", "workbooks", "codes", "audit", "settings"],
  RECEPTIONIST: ["dashboard", "reception", "schedule", "sessions", "students", "followUp", "workbooks", "codes"],
  ACCOUNTANT: ["dashboard", "analytics", "expenses", "workbooks", "codes"],
} satisfies Record<"OWNER" | "MANAGER" | "RECEPTIONIST" | "ACCOUNTANT", string[]>;

/**
 * The teacher nav the gates expect — hand-written on purpose, NOT derived from
 * `TEACHER_NAV`, so it stays an independent oracle: if the real nav changes,
 * `check:permissions` and `seed:verify` fail until this list is updated too.
 * Shared so the two cannot drift apart (they did, at U9 — `profile`).
 * W7a (D-W36): + "assistants". W8a (D-W38): + "workspaces". W8d (D-W41): + "earnings".
 * Y9 (D-Y09): + "centers" (the centre directory, for every teacher).
 * Y13 (D-Y13): + "workbooks" (`workbook.own.view`, TEACHER baseline). This is
 * the nav a role may see; the shell also hides Workbooks for a teacher with
 * no workbook (`withoutEmptyWorkbooks`), so the e2e teachers both have one
 * in the seed.
 * Z7 (D-Z07): + "codes" (`workbook.own.view`), after Workbooks; the shell
 * shows it on the same fact as Workbooks (any product of the ledger).
 */
export const EXPECTED_TEACHER_NAV = ["dashboard", "sessions", "calendar", "students", "classes", "centers", "assessments", "approvals", "earnings", "settlements", "workbooks", "codes", "assistants", "workspaces", "profile"];

/**
 * The minimal shell of a teacher with no branch but a PERSONAL workspace —
 * hand-written, the same oracle discipline. W8a (D-W38): workspaces, centers.
 * W8d (D-W41): + earnings, assistants. W9 (D-W42 item 7): + calendar,
 * assessments. `check:workspaces` compares it with `TEACHER_WORKSPACE_ONLY_NAV`.
 */
export const EXPECTED_WORKSPACE_ONLY_TEACHER_NAV = ["workspaces", "calendar", "assessments", "earnings", "assistants", "centers"];

/**
 * The assistant shell's nav per seeded case (X1) — hand-written from the
 * catalogue (`lib/assistant-catalog.ts`), NOT derived from
 * `lib/assistant-nav.ts`, the same oracle discipline. For a teacher with one
 * branch that allows assistants (baseline TEACHER cells, trusted) and one
 * PERSONAL workspace:
 *  - FULL grants every key but `students.phones`: Home, Exams & homework
 *    (assessments.review), Classes (classes.view, branches), Workspaces,
 *    Requests (requests.manage, a trusted teacher), Overview (analytics.view,
 *    branches) and Earnings (analytics.view);
 *  - the custom check-in case (`checkin.workspace` + `payments.workspace`)
 *    acts only in workspaces: Home and Workspaces — no Earnings, nothing at
 *    the branch.
 * Imported by `seed:verify`, `check:permissions` and `e2e/navigation.spec.ts`.
 */
export const EXPECTED_ASSISTANT_NAV = {
  FULL: ["home", "assessments", "classes", "workspaces", "requests", "overview", "earnings"],
  CHECKIN: ["home", "workspaces"],
} as const;

/**
 * The student and parent navs — hand-written, the same oracle discipline. One
 * constant each for `seed:verify` and `e2e/navigation.spec.ts` (Y17: they each
 * kept a copy until then).
 * Y17 (D-Y17 items 1, 4): + "myClasses" right after Schedule, in both.
 * AA12 (T50, T51): + "performance" after Exams & homework (student); + "assessments"
 * and "performance" after Calendar (parent).
 */
export const EXPECTED_STUDENT_NAV = ["schedule", "myClasses", "calendar", "assessments", "performance", "discover", "reservations"];
export const EXPECTED_PARENT_NAV = ["schedule", "myClasses", "calendar", "assessments", "performance"];

/**
 * The platform admin's nav — hand-written, the same oracle discipline. One
 * constant for `seed:verify`, `check:admin` and `e2e/navigation.spec.ts`
 * (Y19: the first two each kept a copy until then).
 * W6 (D-W35): + "premium" (Teachers). Y19 (D-Y19): + "users", "owners", "watch".
 * Y20 (D-Y20): + "audit" (every platform.* row and every support-mode row).
 * Y21 (D-Y21): + "billing" (KayEdu's plans, payments and who is due).
 * Y22 (D-Y22): + "announcements" (KayEdu's in-app announcements).
 * Z11 (D-Z11): + "limits" (every rate limit and cap, changed from the console).
 */
export const EXPECTED_ADMIN_NAV = ["centers", "platform", "catalog", "premium", "users", "owners", "watch", "audit", "billing", "announcements", "limits"];
