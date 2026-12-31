import type { AssessmentType } from "@prisma/client";

import { formatDay, formatDayRange, formatNumber, formatTime } from "./format.ts";

/**
 * **What staff write to a parent or a student on WhatsApp (ADD3, D-ADD3-5)** —
 * pure: the ready messages of the Contact window. The words are
 * `ContactMessages` in both languages; the person who pressed Contact reads the
 * message, may change it, and sends it themselves. **The app sends nothing.**
 *
 * A message names the student it is about, one class or session, days and
 * times, and who is writing (the branch, or the teacher of a private workspace).
 * These facts are all it can say: there is no field for money, for another
 * student or for the note the teacher wrote for the branch.
 */

export const CONTACT_LOCALES = ["ar", "en"] as const;
export type ContactLocale = (typeof CONTACT_LOCALES)[number];
export const CONTACT_AUDIENCES = ["parent", "student"] as const;
export type ContactAudience = (typeof CONTACT_AUDIENCES)[number];

/** A name in both languages, each as its own reader sees it. */
export type InBoth = Record<ContactLocale, string>;
export const inBoth = (say: (locale: ContactLocale) => string): InBoth => ({ ar: say("ar"), en: say("en") });

/** What the message is about. `subject` is empty for a class with no subject. */
export type ContactFacts =
  | { topic: "own" }
  | { topic: "absentOnce" | "sessionCancelled" | "bookingMissed"; subject: InBoth; date: Date; time: string }
  /** ADD5: they came, and were not let in, because this was required and not done. Never its title. */
  | { topic: "notLetIn"; subject: InBoth; date: Date; time: string; type: AssessmentType }
  | { topic: "sessionMoved"; subject: InBoth; date: Date; time: string; newDate: Date; newTime: string }
  | { topic: "absentSeveral" | "homeworkNotDone"; subject: InBoth; count: number }
  /** `since`: the last day they came, or null when they never did, or not in what the branch may read. */
  | { topic: "away"; since: Date | null }
  /** ADD4: goes with the report's picture, which is shared by hand. The days it covers, and nothing that is on it. */
  | { topic: "report"; from: Date; to: Date };
export type ContactTopic = ContactFacts["topic"];

export type ContactWords = (key: string, values?: Record<string, string | number>) => string;
export type ContactPeople = { sender: InBoth; student: InBoth };

export function contactMessage(facts: ContactFacts, people: ContactPeople, to: ContactAudience, locale: ContactLocale, words: ContactWords): string {
  const name = people.student[locale];
  const greeting = words(`greeting.${to}`, { name, sender: people.sender[locale] });
  if (facts.topic === "own") return `${greeting}\n`;
  const day = (value: Date) => formatDay(value, locale);
  const subject = "subject" in facts ? facts.subject[locale] || words("noSubject") : "";
  const values = (): Record<string, string | number> => {
    switch (facts.topic) {
      case "absentOnce":
      case "sessionCancelled":
      case "bookingMissed":
        return { subject, date: day(facts.date), time: formatTime(facts.time, locale) };
      case "notLetIn":
        return { subject, date: day(facts.date), time: formatTime(facts.time, locale), type: facts.type };
      case "sessionMoved":
        return { subject, date: day(facts.date), time: formatTime(facts.time, locale), newDate: day(facts.newDate), newTime: formatTime(facts.newTime, locale) };
      case "absentSeveral":
      case "homeworkNotDone":
        return { subject, count: facts.count, countText: formatNumber(facts.count, locale) };
      case "report":
        return { dates: formatDayRange(facts.from, facts.to, locale) };
      case "away":
        return { since: facts.since ? "date" : "none", date: facts.since ? day(facts.since) : "" };
    }
  };
  return `${greeting}\n${words(`${to}.${facts.topic}`, { name, ...values() })}`;
}
