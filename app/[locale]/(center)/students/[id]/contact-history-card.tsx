import { MessageCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { ContactedButton } from "@/components/student-contact/contact-button";
import { DetailCard } from "@/components/shared/detail-layout";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import type { actorNames } from "@/lib/db/payments";
import type { listContacts } from "@/lib/db/student-contact";
import { formatDateTime, formatNumber } from "@/lib/format";
import { displayName } from "@/lib/person-name";

type Contact = Awaited<ReturnType<typeof listContacts>>[number];

const TONE = { WILL_COME: "success", NO_ANSWER: "warning", STOPPED: "danger", OTHER: "neutral" } as const satisfies Record<Contact["result"], string>;
/** The newest ones; the rest wait behind one press. */
const FIRST = 5;

/**
 * **Contacts** on a student's page (ADD3, D-ADD3-4): when this branch called or
 * wrote, what came of it, and its own note. For whoever holds "Follow up with
 * students"; never a student's, a parent's or a teacher's to read.
 */
export async function ContactHistoryCard({
  studentProfileId,
  name,
  contacts,
  by,
  locale,
  timeZone,
  canMark = true,
}: {
  studentProfileId: string;
  name: string;
  contacts: readonly Contact[];
  by: Awaited<ReturnType<typeof actorNames>>;
  locale: string;
  timeZone: string;
  /** ADD6: not on a teacher's private student, whom the branch does not contact. */
  canMark?: boolean;
}) {
  const [t, tContact] = await Promise.all([getTranslations("FollowUp.history"), getTranslations("ContactWindow")]);
  const list = (rows: readonly Contact[]) => (
    <ul className="flex flex-col divide-y divide-border">
      {rows.map((row) => {
        const person = by.get(row.contactedBy);
        return (
          <li key={row.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
            <Badge variant={TONE[row.result]} className="w-fit">
              {tContact(`results.${row.result}`)}
            </Badge>
            {row.note ? <p className="text-sm break-words whitespace-pre-line text-text-primary">{row.note}</p> : null}
            <p className="text-xs text-text-secondary">
              {t("meta", { date: formatDateTime(row.contactedAt, locale, timeZone), by: person ? displayName(person, locale) : t("unknown") })}
            </p>
          </li>
        );
      })}
    </ul>
  );
  const older = contacts.slice(FIRST);
  return (
    <DetailCard title={t("title")} description={t("description")}>
      {contacts.length === 0 ? <EmptyState compact icon={<MessageCircle />} title={t("empty")} /> : list(contacts.slice(0, FIRST))}
      {older.length > 0 ? (
        <details>
          <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-lg px-2 text-sm font-medium text-brand focus-ring hover:bg-surface-hover">
            {t("more", { count: formatNumber(older.length, locale) })}
          </summary>
          <div className="mt-2">{list(older)}</div>
        </details>
      ) : null}
      {canMark ? <ContactedButton studentProfileId={studentProfileId} name={name} className="w-full sm:w-fit" /> : null}
    </DetailCard>
  );
}
