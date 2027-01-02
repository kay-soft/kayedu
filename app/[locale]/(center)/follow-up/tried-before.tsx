import { useTranslations } from "next-intl";

import type { SinceContact, Tried, TriedContact } from "@/lib/db/follow-up";
import type { actorNames } from "@/lib/db/payments";
import { formatDate } from "@/lib/format";
import { displayName } from "@/lib/person-name";

/**
 * UP2 (D-UP2-4): what was tried with this student before, and what happened
 * since: "3 Jan, Mona: No answer. “Phone is off.” Absent 1 more time since."
 * The branch's own notes, for whoever opens Follow up; the older ones open in place.
 */
export function TriedBefore({
  tried,
  since,
  by,
  locale,
}: {
  tried: Tried | undefined;
  since: SinceContact | null;
  by: Awaited<ReturnType<typeof actorNames>>;
  locale: string;
}) {
  const t = useTranslations("FollowUp.tried");
  const tHistory = useTranslations("FollowUp.history");
  const tResults = useTranslations("ContactWindow.results");
  const last = tried?.contacts[0];
  if (!tried || !last) return null;
  const line = (contact: TriedContact, times = 1) => {
    const person = by.get(contact.contactedBy);
    const result = tResults(contact.result);
    return (
      <>
        {t("line", {
          date: formatDate(contact.contactedAt, locale),
          by: person ? displayName(person, locale) : tHistory("unknown"),
          result: times > 1 ? t("times", { result, count: times }) : result,
        })}
        {contact.note ? <span className="whitespace-pre-line text-text-primary"> {t("note", { note: contact.note })}</span> : null}
      </>
    );
  };
  return (
    <div className="flex flex-col text-xs break-words text-text-secondary" data-tried>
      <p>
        {line(last, tried.inARow)}
        {since && since.absences > 0 ? ` ${t("absences", { count: since.absences })}` : null}
        {since && since.notDone > 0 ? ` ${t("notDone", { count: since.notDone })}` : null}
      </p>
      {tried.contacts.length > 1 ? (
        <details>
          <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-lg font-medium text-brand focus-ring hover:underline md:min-h-8">
            {t("show", { count: tried.contacts.length })}
          </summary>
          <ul className="flex flex-col gap-1.5 border-s-2 border-border ps-3">
            {tried.contacts.map((contact) => (
              <li key={`${contact.contactedAt.getTime()}-${contact.result}`}>{line(contact)}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
