import type { ReactNode } from "react";

import { loadAssistantContactAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/contact-actions";
import { assistantShell } from "@/app/[locale]/(assistant)/assistant-shell";
import { AppShell } from "@/components/shell/app-shell";
import { ContactWindowProvider } from "@/components/student-contact/contact-window";

/** The assistant experience — gate and shell data in `assistantShell()` (W7a). */
export default async function AssistantLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ teacherId: string }>;
}) {
  const { teacherId } = await params;
  const frame = await assistantShell(teacherId);
  return (
    <AppShell {...frame.props}>
      {/* ADD7: Contact, with `students.phones`: the numbers their teacher typed. Only the teacher adds one. */}
      <ContactWindowProvider load={loadAssistantContactAction.bind(null, teacherId)}>{children}</ContactWindowProvider>
    </AppShell>
  );
}
