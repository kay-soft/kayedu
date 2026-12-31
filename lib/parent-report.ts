import type { ScoreMode } from "./assessments.ts";
import { formatDay, formatDayRange, formatNumber, formatPercent } from "./format.ts";
import type { NotebookCounts } from "./notebook-homework.ts";
import { displayName, type PersonNameFields } from "./person-name.ts";
import { addDays, dateKey, monthToDateUtc } from "./scheduling.ts";
import { classDisplayName, sessionDisplayName, sessionLabelParts, type ClassLabelSource, type SessionLabelSource } from "./session-label.ts";
import type { ReportQuery } from "./validation/parent-report.ts";

/**
 * **The report for the parent (ADD4, D-ADD4)** — the pure half: which days it
 * covers, and every word on it. `lib/db/parent-report.ts` reads; `reportView`
 * turns what was read into finished texts in the report's own language; and the
 * paper (`report-sheet.tsx`), the picture (`report-picture.ts`) and the print of
 * a whole class all draw that one view, so they cannot say different things.
 *
 * The view is all that reaches the browser. It has no field for money, another
 * student, a rank or an average, a teacher's name at a branch, a question or an
 * answer, or a note.
 */

export const REPORT_LOCALES = ["ar", "en"] as const;
export type ReportLocale = (typeof REPORT_LOCALES)[number];

// ── Which days ──────────────────────────────────────────────────────────────

/** A report is about a month or a term. A year is the most it will take. */
export const REPORT_MAX_DAYS = 366;
/** One page for each student, at most this many in one print (D-ADD4-6). */
export const REPORT_CLASS_MAX = 100;

export type ReportPeriod = {
  from: Date;
  to: Date;
  /** Why it starts later than asked: the branch's data window, or longer than a year. */
  cut: "window" | "long" | null;
  /** False when every day asked for is older than the reader may see. */
  readable: boolean;
};

/**
 * This month, last month, one day or two dates — never past today, never before
 * `floor` (rule 9). The dates on the report are the ones that were really read.
 */
export function reportPeriod(query: Pick<ReportQuery, "range" | "date" | "from" | "to">, today: Date, floor: Date | null): ReportPeriod {
  const at = (key: string | null) => (key ? new Date(`${key}T00:00:00.000Z`) : null);
  let { start, end } = monthToDateUtc(today);
  if (query.range === "lastMonth") {
    end = addDays(start, -1);
    start = monthToDateUtc(end).start;
  } else if (query.range === "date") {
    start = end = at(query.date) ?? today;
  } else if (query.range === "range") {
    const [a, b] = [at(query.from) ?? at(query.to) ?? start, at(query.to) ?? at(query.from) ?? end];
    [start, end] = a <= b ? [a, b] : [b, a];
  }
  if (end > today) end = today;
  if (start > end) start = end;
  if (floor && end < floor) return { from: start, to: end, cut: "window", readable: false };
  const longest = addDays(end, 1 - REPORT_MAX_DAYS);
  if (floor && start < floor && floor >= longest) return { from: floor, to: end, cut: "window", readable: true };
  if (start < longest) return { from: longest, to: end, cut: "long", readable: true };
  return { from: start, to: end, cut: null, readable: true };
}

// ── What was read ───────────────────────────────────────────────────────────

export type AttendanceCounts = { present: number; late: number; absent: number };

/** What a result line says. A score is here only when the student, and so the parent, sees it in the app (rule 11). */
export type ReportOutcome =
  | { kind: "score"; score: number; maxScore: number; percentage: number; mode: ScoreMode }
  /** Handed in; the score is not shown to the student: not yet marked, not yet open, or kept hidden. */
  | { kind: "notShown" }
  /** Closed, and never started. */
  | { kind: "missed" }
  /** Still open: not started, or not handed in. */
  | { kind: "open" };

export type ReportResult = {
  type: "EXAM" | "HOMEWORK";
  title: string;
  about: SessionLabelSource;
  /** An exam's day, a homework's last day, in the place's own calendar. */
  day: Date;
  outcome: ReportOutcome;
};

export type ReportData = {
  person: PersonNameFields;
  studentCode: string;
  /** `label: null` = the one-time sessions, together. */
  attendance: ({ label: ClassLabelSource | null } & AttendanceCounts)[];
  /** Null: nothing was checked in these days. "Not checked" is never "Not done". */
  notebook: NotebookCounts | null;
  /** Null: this record is not active here, and nobody reads its results in the app. */
  results: ReportResult[] | null;
};

/** Whose paper it is: the branch, or — for a private class — its teacher. */
export type ReportSender = { name: string; themeColor: string; logo: string | null };

// ── Every word on it ────────────────────────────────────────────────────────

/** Rule 8: present and done green, late and partly amber, absent and not done red. A score has no colour: the report judges nobody. */
export type ReportTone = "good" | "warn" | "bad" | "info" | "plain" | "muted";

export type ReportView = {
  lang: ReportLocale;
  dir: "rtl" | "ltr";
  sender: ReportSender;
  title: string;
  dates: string;
  student: string;
  code: string;
  attendance: {
    title: string;
    /** "Came to 9 of 10 sessions". */
    headline: string | null;
    columns: { name: string; present: string; late: string; absent: string };
    rows: { name: string; present: string; late: string; absent: string; anyLate: boolean; anyAbsent: boolean }[];
    /** Only under two rows or more. */
    total: { name: string; present: string; late: string; absent: string } | null;
    empty: string | null;
  };
  notebook: { title: string; tiles: { name: string; value: string; tone: ReportTone }[]; empty: string | null };
  results: { title: string; rows: { title: string; detail: string; result: string; more: string | null; tone: ReportTone }[]; empty: string | null }[];
  comment: string;
  credit: string;
};

export type ReportWords = (key: string, values?: Record<string, string | number>) => string;

/** Keeps "17 / 20" and a code in their order inside Arabic, on paper and on the canvas alike (LRI … PDI). */
const [LRI, PDI] = [String.fromCharCode(0x2066), String.fromCharCode(0x2069)];
const ltr = (value: string) => `${LRI}${value}${PDI}`;

const came = (row: AttendanceCounts) => row.present + row.late;
const held = (row: AttendanceCounts) => came(row) + row.absent;

export function reportView(data: ReportData, input: { period: Pick<ReportPeriod, "from" | "to">; sender: ReportSender; lang: ReportLocale; words: ReportWords; credit: string }): ReportView {
  const { period, sender, lang, words, credit } = input;
  const n = (value: number) => formatNumber(value, lang);

  // Two classes with one name (a class that ended, and the one after it) are one line to a parent.
  const named = new Map<string, AttendanceCounts & { last: boolean }>();
  for (const { label, ...counts } of data.attendance) {
    const name = label ? classDisplayName(lang, label, words("unnamedClass")) : words("oneTime");
    const row = named.get(name) ?? { present: 0, late: 0, absent: 0, last: label === null };
    named.set(name, { present: row.present + counts.present, late: row.late + counts.late, absent: row.absent + counts.absent, last: row.last });
  }
  const rows = [...named].sort(([a, x], [b, y]) => Number(x.last) - Number(y.last) || held(y) - held(x) || a.localeCompare(b, lang));
  const sum = rows.reduce((all, [, row]) => ({ present: all.present + row.present, late: all.late + row.late, absent: all.absent + row.absent }), { present: 0, late: 0, absent: 0 });
  const counts = (row: AttendanceCounts) => ({ present: n(row.present), late: n(row.late), absent: n(row.absent) });

  const { notebook } = data;
  const results = (type: ReportResult["type"], title: string) => {
    const found = (data.results ?? []).filter((row) => row.type === type);
    return found.length === 0 ? [] : [{ title, empty: null, rows: found.map((row) => resultLine(row, lang, words)) }];
  };
  const shown = [...results("EXAM", words("exams")), ...results("HOMEWORK", words("homework"))];

  return {
    lang,
    dir: lang === "ar" ? "rtl" : "ltr",
    sender,
    title: words("title"),
    dates: formatDayRange(period.from, period.to, lang),
    student: displayName(data.person, lang),
    code: words("code", { code: ltr(data.studentCode) }),
    attendance: {
      title: words("attendance"),
      headline: rows.length === 0 ? null : words("came", { came: n(came(sum)), held: n(held(sum)), count: held(sum) }),
      columns: { name: words("class"), present: words("present"), late: words("late"), absent: words("absent") },
      rows: rows.map(([name, row]) => ({ name, ...counts(row), anyLate: row.late > 0, anyAbsent: row.absent > 0 })),
      total: rows.length > 1 ? { name: words("total"), ...counts(sum) } : null,
      empty: rows.length === 0 ? words("noSessions") : null,
    },
    notebook: {
      title: words("notebook"),
      tiles: notebook
        ? [
            { name: words("done"), value: n(notebook.done), tone: notebook.done > 0 ? "good" : "plain" },
            { name: words("partly"), value: n(notebook.partly), tone: notebook.partly > 0 ? "warn" : "plain" },
            { name: words("notDone"), value: n(notebook.notDone), tone: notebook.notDone > 0 ? "bad" : "plain" },
          ]
        : [],
      empty: notebook ? null : words("noNotebook"),
    },
    results: data.results !== null && shown.length === 0 ? [{ title: words("online"), rows: [], empty: words("noOnline") }] : shown,
    comment: words("comment"),
    credit,
  };
}

function resultLine(row: ReportResult, lang: ReportLocale, words: ReportWords): ReportView["results"][number]["rows"][number] {
  const { outcome } = row;
  const subject = sessionLabelParts(lang, row.about).subjectName ?? sessionDisplayName(lang, row.about);
  // A one-time exam session is often named like the exam itself: said once.
  const detail = [subject === "—" || subject === row.title ? null : subject, formatDay(row.day, lang)].filter(Boolean).join(" · ");
  const line = (result: string, tone: ReportTone, more: string | null = null) => ({ title: row.title, detail, result, more, tone });
  switch (outcome.kind) {
    case "score": {
      // As the teacher chose to show it (D-AA11-2), the other way under it.
      const percent = formatPercent(outcome.percentage, lang);
      const points = ltr(`${formatNumber(outcome.score, lang)} / ${formatNumber(outcome.maxScore, lang)}`);
      return outcome.mode === "POINTS" ? line(points, "plain", percent) : line(percent, "plain", points);
    }
    case "notShown":
      return line(words("notShown"), "muted");
    case "missed":
      return line(words(row.type === "EXAM" ? "notTaken" : "notHandedIn"), "bad");
    case "open":
      return line(words("open"), "info");
  }
}

/** What the picture's file is called on the device: the code and the days, no name. */
export function reportFileName(studentCode: string, period: Pick<ReportPeriod, "from" | "to">): string {
  return `report-${studentCode.replace(/[^\w-]/g, "")}-${dateKey(period.from)}-${dateKey(period.to)}`;
}
