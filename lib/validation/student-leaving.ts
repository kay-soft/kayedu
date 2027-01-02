/**
 * UP2 (D-UP2-2, D-UP2-3): what a deactivation ends and a deletion would take
 * away, as the pages and windows show it. Plain data: names are already in the
 * reader's language (`leavingPlan`, lib/db/student-leaving.ts).
 */
export type StudentHistory = {
  /** Rows on a session's list: present, late or absent. */
  attendance: number;
  payments: number;
  workbooks: number;
  bookings: number;
  /** Homework or an exam; never how many (D-W11). */
  work: boolean;
  /** Something smaller, when nothing above says why. */
  other: boolean;
};

export type StudentLeavingPlan = {
  active: boolean;
  classes: string[];
  /** Upcoming sessions they booked, each with its day and time. */
  sessions: string[];
  requests: number;
  history: StudentHistory;
};

export const hasHistory = (history: StudentHistory): boolean =>
  history.attendance + history.payments + history.workbooks + history.bookings > 0 || history.work || history.other;

export type StudentLeavingAnswer = { plan: StudentLeavingPlan; error?: undefined } | { error: string; plan?: undefined };

/** What holds a teacher at a branch. */
export type TeacherHistory = { classes: number; sessions: number; settlements: number; workbooks: number; /** An exam or homework they made. */ work: boolean };
export const teacherIsHeld = (held: TeacherHistory): boolean =>
  held.classes + held.sessions + held.settlements + held.workbooks > 0 || held.work;
