import { z } from "zod";

/** ADD7: the answers of the preview: a row of the file → the student it is, or "no". Anything else reads as no answer, and the row is asked about again. */
const answers = z.record(z.string().regex(/^\d{1,5}$/), z.string().trim().min(1).max(64));

export function importAnswersFrom(value: unknown): Map<number, string> {
  if (typeof value !== "string") return new Map();
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return new Map();
  }
  const result = answers.safeParse(parsed);
  return result.success ? new Map(Object.entries(result.data).map(([row, answer]) => [Number(row), answer])) : new Map();
}
