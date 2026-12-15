// Relative import on purpose: `npm run check:class-periods` exercises this
// module directly, outside the Next.js runtime (the lib/money.ts reasoning).
import { dateKey } from "./scheduling.ts";

/**
 * A branch's term as a class form offers it, dates as "YYYY-MM-DD".
 * `classStart` is the start date a class takes when the term is chosen (AA1,
 * D-AA1) — decided on the server, on the branch's own calendar day.
 */
export type TermOption = { id: string; name: string; startDate: string; endDate: string; classStart: string };

/**
 * Choosing a term copies `max(term start, the branch's today)` as the class's
 * start and the term's end as its end: a term that has already begun never
 * starts a new class in the past. A term that is over keeps its own start —
 * today would be after its end.
 */
export function termOption(
  term: { id: string; name: string; startDate: Date; endDate: Date },
  today: Date,
): TermOption {
  const startDate = dateKey(term.startDate);
  const endDate = dateKey(term.endDate);
  const todayIso = dateKey(today);
  return {
    id: term.id,
    name: term.name,
    startDate,
    endDate,
    classStart: todayIso > startDate && todayIso <= endDate ? todayIso : startDate,
  };
}
