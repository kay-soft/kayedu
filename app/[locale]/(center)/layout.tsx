import type { ReactNode } from "react";

import { centerShell } from "@/app/[locale]/(center)/center-shell";
import { loadContactAction, markContactedAction, removeFromClassesAction } from "@/app/[locale]/(center)/contact-actions";
import { CenterNumberProvider } from "@/components/center/center-number";
import { ContactWindowProvider } from "@/components/student-contact/contact-window";
import { AppShell } from "@/components/shell/app-shell";
import { AreaMessages } from "@/components/shell/area-messages";
import { ctxCan, requireExperience } from "@/lib/auth/tenant";
import { ROUTES } from "@/lib/routes";

/**
 * The center ERP: staff roles only — the gate and the shell's data are
 * `centerShell()` (center-shell.tsx), shared with Account settings (F2).
 */
export default async function CenterLayout({
  children,
}: {
  children: ReactNode;
}) {
  const frame = await centerShell();
  // The context the shell just resolved (`cache()`).
  const ctx = await requireExperience("center");
  // Never in KayEdu's support mode: the note is the branch's own.
  const canMark = ctxCan(ctx, "student.followUp") && !ctx.support;
  return (
    <AreaMessages area="center">
      <AppShell {...frame.props}>
        {/* ADD3: the one Contact window of these pages. It is asked for on a press; nothing is loaded for it. */}
        <ContactWindowProvider load={loadContactAction} mark={canMark ? markContactedAction : undefined} remove={removeFromClassesAction} studentsPath={ROUTES.centerStudents}>
          {/* ADD7: the one window that asks for a number after staff enrol a teacher's private student with another teacher. */}
          <CenterNumberProvider>
            {frame.lead}
            {frame.replace ?? children}
          </CenterNumberProvider>
        </ContactWindowProvider>
      </AppShell>
    </AreaMessages>
  );
}
