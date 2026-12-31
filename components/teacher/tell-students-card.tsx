import { getLocale, getTranslations } from "next-intl/server";

import { ContactListCard } from "@/components/student-contact/contact-list-card";
import type { StudentsToTell } from "@/lib/db/student-contact";
import { formatDay, formatNumber, formatTime } from "@/lib/format";

/**
 * **Tell your students** (ADD7, D-ADD7-12): a session of this teacher's was cancelled
 * or moved, and these students of theirs expected it. Names only; the numbers come
 * when Contact is pressed. `session` names it where the page is about more than one.
 */
export async function TellStudentsCard({
  tell,
  session,
  studentHref,
}: {
  tell: StudentsToTell & { sessionId: string };
  session?: string;
  /** Null: an assistant has no page of a student. */
  studentHref: ((id: string) => string) | null;
}) {
  const [t, tList, locale] = await Promise.all([getTranslations("OwnContact.tell"), getTranslations("FollowUp"), getLocale()]);
  const { change, students, sessionId } = tell;
  const count = formatNumber(students.length, locale);
  const from = { date: formatDay(change.date, locale), time: formatTime(change.time, locale) };
  return (
    <ContactListCard
      title={t("title", { count })}
      description={
        <>
          {session ? <span className="block font-medium break-words text-text-primary">{session}</span> : null}
          {change.kind === "sessionMoved"
            ? t("moved", { ...from, newDate: formatDay(change.newDate, locale), newTime: formatTime(change.newTime, locale) })
            : t("cancelled", from)}
        </>
      }
      sessionId={sessionId}
      students={students}
      studentHref={studentHref}
      moreLabel={tList("more", { count })}
    />
  );
}
