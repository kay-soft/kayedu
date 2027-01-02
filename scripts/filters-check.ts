/**
 * Filter-parsing check — the gate for "a filter bar round-trips what the user
 * actually picked".
 *
 * This exists because of a real defect that shipped: the Sessions tab's
 * `status` filter was `z.enum([...]).optional()`, but a dropdown's "All"
 * option submits an **empty string**, not nothing. So with Status on "All" —
 * its default — the whole filter object failed to parse, and the page's
 * `safeParse` fallback then replaced *every* filter with its default,
 * including the date range the user had just chosen. The visible symptom was
 * "picking a date range snaps back to today", which points at the date
 * filter; the cause was three fields away.
 *
 * The two rules asserted here follow directly from that:
 *
 *   1. **Every filter schema parses the exact payload its own form submits**,
 *      with every optional control left on its empty default. A filter bar
 *      that cannot parse its own untouched state is broken by construction.
 *   2. **A genuinely invalid value is still rejected** — leniency about `""`
 *      must not become leniency about anything.
 *
 * Pure static analysis of the schemas — no database, no Next.js runtime.
 *
 * Run with:  npm run check:filters
 */
import { analyticsFilterSchema, expenseFilterSchema } from "../lib/validation/analytics.ts";
import { classListFilterSchema } from "../lib/validation/classes.ts";
import { dateFilterSchema } from "../lib/validation/date-filter.ts";
import { sessionListFilterSchema } from "../lib/validation/sessions.ts";
import { parseSessionDates, sessionListHref } from "../lib/validation/session-list.ts";
import { teacherSessionTabSchema } from "../lib/validation/teacher.ts";
import { listedFilterCases } from "./lib/up2-cases.ts";

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

type Schema = { safeParse: (value: unknown) => { success: boolean; data?: unknown; error?: unknown } };

/** What a `<form>` posts: every control present, the untouched ones empty. */
function parses(name: string, schema: Schema, payload: Record<string, string>) {
  const result = schema.safeParse(payload);
  check(
    name,
    result.success,
    result.success ? "" : JSON.stringify(result.error),
  );
  return result;
}

// ── 1. Each filter bar parses its own untouched submission ────────────────

console.log("Every filter bar parses its own form's untouched submission");

// The shared date filter writes all four of its fields on every submit, and
// three of them are empty whenever a quick preset is the active selection.
for (const range of ["day", "week", "month"]) {
  parses(
    `Shared date filter: "${range}" preset (date/from/to all empty)`,
    dateFilterSchema,
    { range, date: "", from: "", to: "" },
  );
}
parses("Shared date filter: a specific date", dateFilterSchema, {
  range: "date",
  date: "2026-09-03",
  from: "",
  to: "",
});
parses("Shared date filter: a custom range", dateFilterSchema, {
  range: "range",
  date: "",
  from: "2026-09-01",
  to: "2026-09-06",
});

// The regression itself: a range picked while every sibling filter sits on
// "All". This is the exact payload that used to fail.
const sessionsRange = parses(
  "Sessions: a custom range with every other filter on All",
  sessionListFilterSchema,
  {
    range: "range",
    date: "",
    from: "2026-09-01",
    to: "2026-09-06",
    teacherId: "",
    subjectId: "",
    classGroupId: "",
    status: "",
  },
);
if (sessionsRange.success) {
  const data = sessionsRange.data as { range: string; from: string | null; to: string | null };
  check(
    "Sessions: that range survives parsing instead of falling back to today",
    data.range === "range" && data.from === "2026-09-01" && data.to === "2026-09-06",
    JSON.stringify(data),
  );
}

parses("Sessions: a specific date with every other filter on All", sessionListFilterSchema, {
  range: "date",
  date: "2026-09-03",
  from: "",
  to: "",
  teacherId: "",
  subjectId: "",
  classGroupId: "",
  status: "",
});

// BUG8 (note 36, D-BUG8-7) old -> new: Today / Upcoming / Past are gone; the
// teacher's Sessions page has My sessions and Requested, and a date filter
// whose bare state is "the next and the last ones".
parses("Teacher sessions: the Requested tab", teacherSessionTabSchema, { tab: "requested" });
for (const [name, query, expected] of [
  ["untouched, every field empty", { range: "", date: "", from: "", to: "" }, "latest"],
  ["Today", { range: "today", date: "", from: "", to: "" }, "today"],
  ["Next 30 days", { range: "next30", date: "", from: "", to: "" }, "next30"],
  ["one day", { range: "date", date: "2026-09-01", from: "", to: "" }, "custom 2026-09-01 2026-09-01"],
  ["from-to", { range: "range", date: "", from: "2026-09-01", to: "2026-09-06" }, "custom 2026-09-01 2026-09-06"],
  ["to before from", { range: "range", date: "", from: "2026-09-06", to: "2026-09-01" }, "custom 2026-09-01 2026-09-06"],
  ["a day that does not exist", { range: "date", date: "2026-02-30" }, "latest"],
  ["an unknown range", { range: "decade", from: "2026-09-01" }, "latest"],
  ["an old ?tab=past link", { tab: "past" }, "latest"],
] as const) {
  const dates = parseSessionDates(query);
  const read = dates.kind === "custom" ? `custom ${dates.from} ${dates.to}` : dates.kind;
  check(`BUG8: a session list's dates: ${name}`, read === expected, read);
  check(
    `BUG8: …and its address reads back the same: ${name}`,
    JSON.stringify(parseSessionDates(Object.fromEntries(new URL(sessionListHref("https://k/x", dates, { class: "c", place: null }, 2)).searchParams))) === JSON.stringify(dates),
  );
}

parses("Analytics: a custom range with the teacher filter on All", analyticsFilterSchema, {
  range: "range",
  date: "",
  from: "2026-09-01",
  to: "2026-09-06",
  teacherId: "",
});

parses("Expenses: a custom range", expenseFilterSchema, {
  range: "range",
  date: "",
  from: "2026-09-01",
  to: "2026-09-06",
});

parses("Classes: every filter on All", classListFilterSchema, {
  teacherId: "",
  subjectId: "",
  gradeId: "",
  educationSystemId: "",
});
// AA4 (B.4): wherever Grade is a filter, System is one too.
for (const [name, schema] of [["Sessions", sessionListFilterSchema], ["Classes", classListFilterSchema]] as const) {
  // No range: Sessions' defaults to "day" ("today" is not one of its ranges); Classes has none.
  const chosen = schema.safeParse({ gradeId: "g", educationSystemId: "s" });
  check(
    `AA4: ${name}: the education system and the grade are both read from the address`,
    chosen.success && chosen.data.educationSystemId === "s" && chosen.data.gradeId === "g",
    JSON.stringify(chosen),
  );
}

// ── 2. Tolerating "" must not mean tolerating anything ────────────────────

console.log("\nA genuinely invalid filter value is still rejected");

check(
  "Sessions: a bogus status is rejected",
  !sessionListFilterSchema.safeParse({ range: "day", status: "NONSENSE" }).success,
);
// AA1 (D-AA1): moved sessions are always listed; an old link's param is ignored, not an error.
const oldMovedLink = sessionListFilterSchema.safeParse({ range: "week", moved: "on" });
check(
  "Sessions: an old ?moved=on link still parses, and the param is dropped",
  oldMovedLink.success && oldMovedLink.data.range === "week" && !("moved" in oldMovedLink.data),
);
check(
  "Sessions: a bogus range is rejected",
  !sessionListFilterSchema.safeParse({ range: "decade" }).success,
);
check(
  // BUG8 old -> new: "reads as Today" -> "reads as My sessions"; an old link's tab too.
  "Teacher sessions: no tab, or an unknown one, reads as My sessions (never a broken page)",
  [{}, { tab: "NONSENSE" }, { tab: "today" }, { tab: "upcoming" }, { tab: "past" }].every((query) => teacherSessionTabSchema.parse(query).tab === "sessions"),
);

listedFilterCases(check);

if (failures > 0) {
  console.error(`\n${failures} filter check(s) failed.`);
  process.exit(1);
}
console.log("\nAll filter checks passed.");
