import { PrivateContactNote } from "@/components/center/private-student";
import { ContactButton } from "@/components/student-contact/contact-button";
import { DetailCard } from "@/components/shared/detail-layout";
import { Ltr } from "@/components/shared/ltr";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/** `privateOf` (ADD6): a teacher's private student: who contacts them, in place of the button. */
export type ContactListStudent = { id: string; name: string; studentCode: string; privateOf?: string[] };

/** A class of a hundred stays one screen: the rest waits behind "Show all". */
const FIRST = 12;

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
}: {
  title: string;
  description: string;
  sessionId: string;
  students: readonly ContactListStudent[];
  moreLabel: string;
}) {
  const list = (rows: readonly ContactListStudent[]) => (
    <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((student) => (
        <li key={student.id} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border p-3" data-contact-row>
          <div className="min-w-0">
            <Link href={ROUTES.centerStudent(student.id)} title={student.name} className="block truncate rounded-sm text-sm font-medium text-brand focus-ring hover:underline">
              {student.name}
            </Link>
            <p className="text-xs text-text-secondary">
              <Ltr>{student.studentCode}</Ltr>
            </p>
          </div>
          {student.privateOf ? (
            <PrivateContactNote teachers={student.privateOf} className="max-w-1/2 text-end text-xs text-text-secondary" />
          ) : (
            <ContactButton studentProfileId={student.id} name={student.name} place={{ kind: "session", sessionId }} className="shrink-0" />
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <DetailCard title={title} description={description}>
      {list(students.slice(0, FIRST))}
      {students.length > FIRST ? (
        <details>
          <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-lg px-2 text-sm font-medium text-brand focus-ring hover:bg-surface-hover">{moreLabel}</summary>
          <div className="mt-2">{list(students.slice(FIRST))}</div>
        </details>
      ) : null}
    </DetailCard>
  );
}
