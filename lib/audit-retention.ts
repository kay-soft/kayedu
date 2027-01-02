/**
 * How long each audit row is kept (Z10, D-Z10 item 2) — the one list.
 *
 * Two tiers, chosen by the row's `action`:
 * - **Kept 5 years** — money, permissions and roles, security, billing,
 *   attendance corrections, and everything else CLAUDE.md rule 7 names
 *   (support-mode writes included: a row KayEdu wrote in support mode is kept
 *   5 years whatever its action, D-Z10 (b)). Long enough to settle a dispute;
 *   OD-2's legal review may change the 5 years.
 * - **Kept 30 days** — routine operations: classes, sessions, rooms,
 *   settings, catalogs, notices, requests and the like.
 *
 * **An action in neither list is kept 5 years** (the safe default): the prune
 * deletes 30-day rows only when their action is listed below, never by
 * elimination. `npm run check:audit-retention` (static) fails on any action
 * the code writes that is not classified here, and on a pattern that could
 * match in both lists.
 *
 * A pattern is an exact action ("attendance.correct") or a prefix ending in a
 * dot ("payment." — every action that starts with it). No `%` or `_`: the
 * prune turns prefixes into SQL `LIKE 'prefix%'` patterns.
 *
 * Pure on purpose (no `@/` imports, no Prisma): the gates and
 * `lib/db/audit-prune.ts` read it outside the Next.js runtime.
 */

/** Routine rows: deleted once older than this many days. */
export const ROUTINE_AUDIT_RETENTION_DAYS = 30;
/** Money and security rows: deleted once older than this many years (OD-2 may change it). */
export const KEPT_AUDIT_RETENTION_YEARS = 5;
/** The Audit trail screens open on this many days (D-Z10 item 4). */
export const AUDIT_TRAIL_DEFAULT_DAYS = 30;
/** The prune runs at most once a day, on a read (D-Z10 item 3 — no cron, rule 12). */
export const AUDIT_PRUNE_INTERVAL_HOURS = 24;
/** Rows deleted per statement. */
export const AUDIT_PRUNE_BATCH_SIZE = 5_000;
/** The prune's own row (kept 5 years — the record that deleting happened). */
export const AUDIT_PRUNE_ACTION = "audit.prune";

export type AuditRetentionTier = "FIVE_YEARS" | "THIRTY_DAYS";

/** Kept 5 years. */
export const FIVE_YEAR_AUDIT_ACTIONS: readonly string[] = [
  // Money — payments, refunds, discounts, settlements, expenses (rule 2, rule 7),
  // and a corrected payment method of any of them (`payment.method.correct`, BUG1B).
  "payment.",
  "refund.",
  "settlement.",
  "session.discount.",
  // AA6 (T21): a session's branch cut changed, its payments recorded again.
  "session.cut.change",
  "expense.",
  // Workbooks and codes: sales, the teacher's payment, deletes, and the stock
  // ledger (restock at a price, returns, write-offs — D-Z10 (a)).
  "workbook.sale",
  "workbook.sale.void",
  "workbook.teacher.pay",
  "workbook.delete",
  "workbook.stock.",
  // Permissions, roles and branch grants (rule 6, rule 7).
  "permission.",
  "membership.",
  // ADD6 (D-ADD6-2): whether a teacher may bring private students of their own.
  "teacher.privateStudents",
  // ADD7: a private student became the center's own, or their record was taken off an
  // account by their teacher; and a teacher's own copies changed, deleted or downloaded
  // (written with no centre, so no branch's trail holds them).
  "student.private.",
  "teacher.contact.",
  "invitation.",
  "assistant.",
  // Attendance corrections (rule 7) — and, AA13 (D-AA13-5), an essay's marks,
  // given or corrected: what a student's result was changed from and to.
  "attendance.correct",
  "attempt.grade",
  // ADD8 (D-ADD8-5): a name of Fast attendance corrected, or taken off its session.
  "fastName.",
  // Security: sign-ins, credentials, identity links and access to a person's data.
  "user.sessions.cutoff",
  "account.",
  // GO4 (OD-4): an Owner took a copy of a branch's data.
  "center.data.export",
  "family.",
  "student.block",
  "student.unblock",
  // GO1, until UP1 deleted it: nothing writes it now; the rows that exist are kept and read.
  "student.consent",
  // GO3 (D-GO3-7): whose record it is — "That's me", "Not me" and its undo
  // (written with no centre, so no branch's trail holds them), a phone changed
  // on a student's record, and a new number sent, used or ignored.
  "person.phone.",
  "student.phone.",
  "workspace.invitation.",
  "workspace.code.",
  "workspace.student.invite",
  // AA10 (T33): a registration link made or revoked, and an account joining
  // through one (a profile linked to the account — an identity link).
  "workspace.joinLink.",
  "workspace.join",
  // KayEdu: users (ban, sign-out, passwords), support mode, billing, premium,
  // a branch's lifecycle, deletes and limits.
  // GO2 (D-GO2): "platform.user.phone.release" — a number KayEdu took off an account — is one of these.
  "platform.user.",
  "platform.support.",
  // AA10 (T37): KayEdu opening a teacher's workspace read-only (a support session).
  "platform.workspace.view",
  "platform.billing.",
  "platform.payment.",
  "platform.premium.",
  "platform.branch.delete",
  "platform.branch.restore",
  "platform.branch.pause",
  "platform.branch.pause.end",
  "platform.center.",
  "platform.organization.",
  // Z11 (D-Z11): a limit changed on /admin/limits — security (sign-in and lookup floors live there).
  "platform.limits.",
  // FIX2 (D-FIX2-7): all phone codes stopped, and started again.
  "platform.codes.",
  // The audit log's own maintenance.
  "audit.",
];

/** Kept 30 days. */
export const THIRTY_DAY_AUDIT_ACTIONS: readonly string[] = [
  // Classes and sessions (not their money — session.discount.* is above).
  "classGroup.",
  "session.create",
  "session.delete",
  "session.cancel",
  "session.close",
  "session.reschedule",
  // AA6 (T17): the same session, new hours (the payments it voided have their own rows).
  "session.hours.change",
  "session.rooms.update",
  // BUG2 (note 3): how students book a revision — the option and counts only.
  "session.booking.update",
  "session.shareOverride.update",
  "session.workbook.attach",
  "session.workbook.detach",
  // AA12 (T36, D-AA12-1): the note for students — ids only, never the text.
  "session.studentNote.update",
  // ADD1 (D-ADD1-8): notebook homework given and checked — ids and counts only.
  "homework.notebook.",
  // ADD5 (D-ADD5-12): what the door answered about a student — ids, and "homework" or "exam".
  "attendance.entry.",
  // ADD3 (D-ADD3-4): a student or parent contacted — the result only, never the note.
  "student.contact",
  // ADD4 (D-ADD4-7): a report for the parent opened — ids and dates only. (A class's is "classGroup.", above.)
  "student.report",
  "schedule.conflict.confirm",
  "holiday.",
  "term.",
  // Rooms, branch settings and catalogs.
  "room.",
  "center.settings.update",
  // AA14 (U2): opening hours and special days — days and times only.
  "branch.hours.",
  "center.logo.update",
  "center.logo.remove",
  "catalog.selection.update",
  "catalog.scope.update",
  // BUG4: a branch asks KayEdu for a missing entry, and KayEdu's answers.
  "catalog.request.",
  "paymentMethod.",
  "expenseCategory.",
  "workbook.create",
  "workbook.update",
  // Students and teachers: records, grades, photos (old rows), imports (AA9 — counts only).
  "student.create",
  "student.import",
  // ADD6: how many private students a teacher brought in one act.
  "student.bring",
  "teacher.import",
  "student.delete",
  // ADD7 (decision 8): many at once from the Students page, one row for each student.
  "student.classes.leave",
  "student.deactivate",
  "student.promote",
  "student.grade.account",
  "student.grade.promote",
  "student.grade.promote.undo",
  "student.photo.",
  "teacher.photo.",
  "enrollment.",
  // Requests, bookings and reservations.
  "changeRequest.",
  "teacherRequestBlock.",
  "sessionBooking.",
  "reservation.",
  // Exams and homework. An attempt's actions are listed one by one, not as
  // "attempt.": the prune deletes by prefix in SQL, so the prefix would take
  // attempt.grade (kept 5 years, above) with it.
  "assessment.",
  "attempt.start",
  "attempt.submit",
  // Workspaces (their links and codes are above).
  "workspace.create",
  "workspace.rename",
  // AA10 (T32): the workspace's colour.
  "workspace.color",
  "workspace.archive",
  "workspace.unarchive",
  "workspace.student.add",
  "workspace.student.parent",
  // KayEdu's routine: the catalog, notices, notes, a branch's details.
  "platform.catalog.",
  "platform.announcement.",
  "platform.note.create",
  "platform.branch.update",
];

function isPrefix(pattern: string): boolean {
  return pattern.endsWith(".");
}

/** Does `action` match one pattern (exact, or a prefix ending in "."). */
export function auditActionMatches(action: string, pattern: string): boolean {
  return isPrefix(pattern) ? action.startsWith(pattern) : action === pattern;
}

function inList(action: string, list: readonly string[]): boolean {
  return list.some((pattern) => auditActionMatches(action, pattern));
}

/** Whether `action` is classified in either list (the gate's question). */
export function isClassifiedAuditAction(action: string): boolean {
  return inList(action, FIVE_YEAR_AUDIT_ACTIONS) || inList(action, THIRTY_DAY_AUDIT_ACTIONS);
}

/**
 * The tier of one row. A support-mode row (`PLATFORM_SUPPORT`) is kept 5
 * years whatever its action; otherwise 30 days only when the action is on the
 * 30-day list and not on the 5-year one; anything else 5 years.
 */
export function auditRetentionTier(action: string, actorKind: "USER" | "PLATFORM_SUPPORT" = "USER"): AuditRetentionTier {
  if (actorKind !== "USER") return "FIVE_YEARS";
  if (inList(action, FIVE_YEAR_AUDIT_ACTIONS)) return "FIVE_YEARS";
  return inList(action, THIRTY_DAY_AUDIT_ACTIONS) ? "THIRTY_DAYS" : "FIVE_YEARS";
}

/** The 30-day list split for SQL: exact actions, and `LIKE` patterns for the prefixes. */
export function thirtyDaySqlPatterns(): { exact: string[]; like: string[] } {
  return {
    exact: THIRTY_DAY_AUDIT_ACTIONS.filter((pattern) => !isPrefix(pattern)),
    like: THIRTY_DAY_AUDIT_ACTIONS.filter(isPrefix).map((pattern) => `${pattern}%`),
  };
}

/**
 * Pairs of patterns (5-year, 30-day) that some action could match at once —
 * must be empty. Also flags a pattern carrying a SQL wildcard.
 */
export function auditRetentionConflicts(): string[] {
  const problems: string[] = [];
  for (const pattern of [...FIVE_YEAR_AUDIT_ACTIONS, ...THIRTY_DAY_AUDIT_ACTIONS]) {
    if (!/^[A-Za-z0-9.]+$/.test(pattern)) problems.push(`"${pattern}" has a character other than letters, digits and dots`);
  }
  for (const five of FIVE_YEAR_AUDIT_ACTIONS) {
    for (const thirty of THIRTY_DAY_AUDIT_ACTIONS) {
      const overlap =
        five === thirty ||
        (isPrefix(five) && thirty.startsWith(five)) ||
        (isPrefix(thirty) && five.startsWith(thirty));
      if (overlap) problems.push(`"${five}" (5 years) and "${thirty}" (30 days) overlap`);
    }
  }
  return problems;
}

/** The cut-off dates for `now`: 30 days back, and 5 calendar years back. */
export function auditRetentionCutoffs(now: Date): { routine: Date; kept: Date } {
  const routine = new Date(now.getTime() - ROUTINE_AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const kept = new Date(now);
  kept.setUTCFullYear(kept.getUTCFullYear() - KEPT_AUDIT_RETENTION_YEARS);
  return { routine, kept };
}
