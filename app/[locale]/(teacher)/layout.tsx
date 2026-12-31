import type { ReactNode } from "react";

import { loadOwnContactAction } from "@/app/[locale]/(teacher)/teacher/students/contact-actions";
import { teacherShell } from "@/app/[locale]/(teacher)/teacher-shell";
import { AppShell } from "@/components/shell/app-shell";
import { AreaMessages } from "@/components/shell/area-messages";
import { ContactWindowProvider } from "@/components/student-contact/contact-window";
import { ROUTES } from "@/lib/routes";

/** The teacher portal — gate and shell data in `teacherShell()`, shared with Account settings (F2). */
export default async function TeacherLayout({
  children,
}: {
  children: ReactNode;
}) {
  const frame = await teacherShell();
  return (
    <AreaMessages area="teacher">
      <AppShell {...frame.props}>
        {frame.lead}
        {/* ADD7: Contact, with the numbers of the teacher's own copies. A workspace has its own window inside this one. */}
        <ContactWindowProvider load={loadOwnContactAction} contactsPath={ROUTES.teacherPrivateStudents()}>
          {frame.replace ?? children}
        </ContactWindowProvider>
      </AppShell>
    </AreaMessages>
  );
}
