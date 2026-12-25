import type { ReactNode } from "react";

import { teacherShell } from "@/app/[locale]/(teacher)/teacher-shell";
import { AppShell } from "@/components/shell/app-shell";
import { AreaMessages } from "@/components/shell/area-messages";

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
        {frame.replace ?? children}
      </AppShell>
    </AreaMessages>
  );
}
