/**
 * An essay's words (AA11, T46, D-AA11-6) — the one counter, pure and
 * browser-safe: the student's live count while typing and the server's limit
 * check (`essayTextRefusal` in lib/assessments.ts) read the same rule. A word
 * is a run of anything that is not whitespace, in any script.
 */

/** The most characters an essay answer may hold, whatever its words (a CHECK backs it). */
export const ESSAY_MAX_CHARS = 20_000;

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === "" ? 0 : trimmed.split(/\s+/u).length;
}
