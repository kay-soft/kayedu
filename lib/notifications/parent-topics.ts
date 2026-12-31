/**
 * **What a parent is told about their children** (ADD2, D-ADD2-1): four topics,
 * one switch each on Account → Family. Pure, so the server, the page and the
 * gates read one list.
 *
 * A switch is a moment on the parent's own `User` row, not a yes or no: null is
 * off, and a time is "on since then". One value answers two questions, "do they
 * want it?" and "is this from before?" — nothing that happened before the
 * moment is ever told (D-ADD2-3).
 */
export const PARENT_TOPICS = ["absent", "homework", "results", "sessions"] as const;
export type ParentTopic = (typeof PARENT_TOPICS)[number];

/** Each topic's column on `User`. */
export const TOPIC_SINCE = {
  absent: "childAbsentSince",
  homework: "childHomeworkSince",
  results: "childResultsSince",
  sessions: "childSessionsSince",
} as const satisfies Record<ParentTopic, string>;

/** The four columns, for a read of the reader's own row. */
export const TOPIC_SELECT = {
  childAbsentSince: true,
  childHomeworkSince: true,
  childResultsSince: true,
  childSessionsSince: true,
} as const;

export type ParentTopicsSince = Record<(typeof TOPIC_SINCE)[ParentTopic], Date | null>;

/** Which switches are on, for Account → Family. */
export function topicsOn(row: ParentTopicsSince): Record<ParentTopic, boolean> {
  return {
    absent: row.childAbsentSince !== null,
    homework: row.childHomeworkSince !== null,
    results: row.childResultsSince !== null,
    sessions: row.childSessionsSince !== null,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How far back the bell looks for what nobody wrote at the time (a homework that
 * closed, a result that came out), and how old a session may be when it is
 * closed at last and still be worth telling. The "marked" notice's own span
 * (`ASSESSMENT_GRADED_LOOKBACK_DAYS`).
 */
export const PARENT_LOOKBACK_DAYS = 30;

export function parentLookback(now: Date): Date {
  return new Date(now.getTime() - PARENT_LOOKBACK_DAYS * DAY_MS);
}
