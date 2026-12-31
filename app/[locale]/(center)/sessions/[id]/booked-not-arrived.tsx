"use client";

import { UserCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { useRequestCheckIn } from "@/app/[locale]/(center)/sessions/[id]/session-check-in-provider";
import { CancelBookingButton } from "@/components/center/cancel-booking-button";
import { PrivateStudentBadge } from "@/components/center/private-student";
import { ContactButton } from "@/components/student-contact/contact-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ApprovalsActionState } from "@/lib/validation/approvals";
import type { StudentFacts } from "@/lib/student-facts";

export type BookedStudent = {
  bookingId: string;
  studentProfileId: string;
  name: string;
  studentCode: string;
  /** ADD6: a teacher's private student: whose. The branch has no contact for them. */
  privateOf?: string[];
  /** AA9 (T1): grade, system, phone, account link. */
  facts: StudentFacts | null;
};

/**
 * "Booked — not arrived (n)" (F6): students who booked this one session
 * online and have not been checked in yet. Check in opens the same confirm
 * panel as every other pick on this page (T2) — "Booked", the session's price,
 * a payment method — and nothing is written until it is confirmed. A booked
 * no-show writes nothing at close (absences stay enrolled-only, R2).
 *
 * T7: staff who may confirm a booking (and a teacher, on their own classes)
 * can also **Cancel booking** — `cancelAction` is the caller's own Server
 * Action, so the gate and the teacher pin stay with the caller.
 */
export function BookedNotArrived({
  students,
  canCheckIn,
  contactSessionId,
  cancelAction,
}: {
  students: BookedStudent[];
  canCheckIn: boolean;
  /** ADD3: this session, for whoever may see a student's phone (`student.manage`). */
  contactSessionId?: string;
  /** Present only when the viewer may cancel a booking here. */
  cancelAction?: (state: ApprovalsActionState, formData: FormData) => Promise<ApprovalsActionState>;
}) {
  const t = useTranslations("Sessions.booked");
  const requestCheckIn = useRequestCheckIn();

  if (students.length === 0) return null;

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <p className="text-sm font-medium text-text-primary">{t("notArrived", { count: students.length })}</p>
      <ul className="flex flex-col gap-2">
        {students.map((student) => (
          <li
            key={student.studentProfileId}
            className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium text-text-primary">{student.name}</p>
                <p className="text-xs text-text-muted" dir="ltr">
                  {student.studentCode}
                </p>
              </div>
              <Badge variant="info">{t("badge")}</Badge>
              {student.privateOf ? <PrivateStudentBadge teachers={student.privateOf} /> : null}
            </div>
            {canCheckIn || contactSessionId || cancelAction ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                {canCheckIn ? (
                  <Button
                    type="button"
                    className="h-11 w-full px-4 sm:w-auto"
                    onClick={() =>
                      requestCheckIn({
                        id: student.studentProfileId,
                        name: student.name,
                        code: student.studentCode,
                        facts: student.facts,
                        enrolled: false,
                      })
                    }
                  >
                    <UserCheck className="size-4" aria-hidden />
                    {t("checkIn")}
                  </Button>
                ) : null}
                {contactSessionId && !student.privateOf ? (
                  <ContactButton
                    studentProfileId={student.studentProfileId}
                    name={student.name}
                    place={{ kind: "session", sessionId: contactSessionId }}
                    className="w-full sm:w-auto"
                  />
                ) : null}
                {cancelAction ? <CancelBookingButton id={student.bookingId} action={cancelAction} /> : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
