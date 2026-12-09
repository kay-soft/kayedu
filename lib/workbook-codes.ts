/**
 * **Access codes (Z7, D-Z07)** — the pure rules a codes product's codes follow,
 * shared by the writer (lib/db/workbooks.ts), the Server Actions, the pages
 * and `check:workbooks`. No database and no Next here: the client's Add codes
 * dialog runs the same parser the server does, and the server parses again.
 *
 * A code is a secret (D-Z07 item 4): it is shown masked everywhere but where
 * the rule allows it in full, and it never goes into an audit row, a
 * notification or a log. Errors carry **line numbers only**, never the text.
 */

/** At most this many codes in one "Add codes" batch (D-Z07 item 2). */
export const MAX_CODES_PER_BATCH = 1000;

/** A code is 1 to 100 characters after trimming (CHECK `WorkbookCode_code_shape`). */
export const WORKBOOK_CODE_MAX = 100;

/** The largest text an Add codes form may post (1,000 lines of 100 characters, with room for line breaks). */
export const CODE_BATCH_TEXT_MAX = MAX_CODES_PER_BATCH * (WORKBOOK_CODE_MAX + 2);

/** The file types Add codes reads ("one per line"). */
export const CODE_FILE_ACCEPT = ".txt,.csv,text/plain,text/csv";

export type CodeBatchError =
  | { error: "codesRequired" }
  | { error: "tooManyCodes"; count: number }
  | { error: "badCodeLines"; blank: number[]; duplicate: number[]; tooLong: number[] };

/**
 * One batch of pasted or uploaded codes, one per line (D-Z07 item 2). Each
 * line is trimmed (a leading byte-order mark and one pair of surrounding
 * double quotes — a one-column .csv — are dropped too). Blank lines at the
 * very end are ignored (a file ends with a line break); any other blank
 * line, a line longer than `WORKBOOK_CODE_MAX`, and a code that repeats an
 * earlier line refuse the whole batch, with their **line numbers** (1-based,
 * as an editor counts them). More than `MAX_CODES_PER_BATCH` codes is
 * refused. Codes already on the product are the writer's check (under the
 * workbook's lock).
 */
export function parseCodeBatch(text: string): { ok: true; codes: string[] } | ({ ok: false } & CodeBatchError) {
  const lines = text.replace(/^﻿/, "").split(/\r\n|\r|\n/);
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length === 0) return { ok: false, error: "codesRequired" };
  if (lines.length > MAX_CODES_PER_BATCH) return { ok: false, error: "tooManyCodes", count: lines.length };

  const codes: string[] = [];
  const blank: number[] = [];
  const duplicate: number[] = [];
  const tooLong: number[] = [];
  const seen = new Set<string>();
  lines.forEach((raw, index) => {
    const line = index + 1;
    let code = raw.trim();
    if (code.length >= 2 && code.startsWith('"') && code.endsWith('"')) code = code.slice(1, -1).trim();
    if (code === "") {
      blank.push(line);
      return;
    }
    if (code.length > WORKBOOK_CODE_MAX) {
      tooLong.push(line);
      return;
    }
    if (seen.has(code)) {
      duplicate.push(line);
      return;
    }
    seen.add(code);
    codes.push(code);
  });
  if (blank.length > 0 || duplicate.length > 0 || tooLong.length > 0) {
    return { ok: false, error: "badCodeLines", blank, duplicate, tooLong };
  }
  return { ok: true, codes };
}

/**
 * The line numbers of a batch's codes that the product already holds, given
 * the codes it holds among them — 1-based, in batch order.
 */
export function existingCodeLines(codes: readonly string[], existing: ReadonlySet<string>): number[] {
  const lines: number[] = [];
  codes.forEach((code, index) => {
    if (existing.has(code)) lines.push(index + 1);
  });
  return lines;
}

/** The mask's dots. */
export const CODE_MASK = "••••";

/**
 * A code as everyone but those the rule allows sees it (D-Z07 item 4): its
 * last 4 characters behind dots. A short code shows less, so a mask never
 * gives most of a code away: under 8 characters only its last half (rounded
 * down) shows, and 1 character shows nothing.
 */
export function maskCode(code: string): string {
  const shown = code.length >= 8 ? 4 : Math.floor(code.length / 2);
  return shown > 0 ? `${CODE_MASK}${code.slice(-shown)}` : CODE_MASK;
}

/**
 * Line numbers for a message: the first `max` joined with ", ", and how many
 * more there are (0 when all fit).
 */
export function lineList(lines: readonly number[], max = 10): { list: string; more: number } {
  return { list: lines.slice(0, max).join(", "), more: Math.max(0, lines.length - max) };
}
