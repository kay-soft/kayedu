import { PrivateApartNote } from "@/components/center/private-student";
import { ContactButton } from "@/components/student-contact/contact-button";
import type { ReactNode } from "react";

import { DetailCard } from "@/components/shared/detail-layout";
import { Ltr } from "@/components/shared/ltr";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/** `privateOf` (ADD6): a teacher's private student: they stand apart, with no button (ADD7). */
export type ContactListStudent = { id: string; name: string; studentCode: string; privateOf?: string[] };

/** A class of a hundred stays one screen: the rest waits behind "Show all". */
const FIRST = 12;
const MORE = "flex min-h-11 w-fit cursor-pointer items-center rounded-lg px-2 text-sm font-medium text-brand focus-ring hover:bg-surface-hover";

/**
 * A session's students with a Contact button each (ADD3, D-ADD3-9): who was
 * absent once it is closed, and whom to tell when it is cancelled or moved.
 * Names and codes only; the numbers come when somebody presses.
 */
export function ContactListCard({
  title,
  description,
  sessionId,
  students,
  moreLabel,
  apartLabel,
  studentHref = ROUTES.centerStudent,
}: {
  title: string;
  description: ReactNode;
  sessionId: string;
  students: readonly ContactListStudent[];
  moreLabel: string;
  /** Opens the names of the private students (`privateOf`); only the branch's lists have any. */
  apartLabel?: string;
  /** Where a name leads: the branch's own page, a teacher's (ADD7), or nowhere (null). */
  studentHref?: ((id: string) => string) | null;
}) {
  const list = (rows: readonly ContactListStudent[]) => (
    <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((student) => (
        <li key={student.id} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border p-3" data-contact-row>
          <div className="min-w-0">
            {studentHref ? (
              <Link href={studentHref(student.id)} title={student.name} className="block truncate rounded-sm text-sm font-medium text-brand focus-ring hover:underline">
                {student.name}
              </Link>
            ) : (
              <p className="text-sm font-medium break-words text-text-primary">{student.name}</p>
            )}
            <p className="text-xs text-text-secondary">
              <Ltr>{student.studentCode}</Ltr>
            </p>
          </div>
          {student.privateOf ? null : (
            <ContactButton studentProfileId={student.id} name={student.name} place={{ kind: "session", sessionId }} className="shrink-0" />
          )}
        </li>
      ))}
    </ul>
  );
  // ADD7 (D-ADD7-12): the branch's own first, then a teacher's private students, under whose they are.
  const own = students.filter((student) => !student.privateOf);
  const apart = students.filter((student) => student.privateOf);
  return (
    <DetailCard title={title} description={description}>
      {own.length > 0 ? list(own.slice(0, FIRST)) : null}
      {own.length > FIRST ? (
        <details>
          <summary className={MORE}>{moreLabel}</summary>
          <div className="mt-2">{list(own.slice(FIRST))}</div>
        </details>
      ) : null}
      {apart.length > 0 ? (
        <div className="flex flex-col gap-2">
          <PrivateApartNote of={apart.map((student) => student.privateOf ?? [])} />
          <details>
            <summary className={MORE}>{apartLabel}</summary>
            <div className="mt-2">{list(apart)}</div>
          </details>
        </div>
      ) : null}
    </DetailCard>
  );
}
