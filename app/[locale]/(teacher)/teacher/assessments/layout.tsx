import type { ReactNode } from "react";

import { AreaMessages } from "@/components/shell/area-messages";

/** What this section's browser components say (GO4, lib/i18n/client-messages.ts). */
export default function TeacherAssessmentsMessages({ children }: { children: ReactNode }) {
  return <AreaMessages area="teacherAssessments">{children}</AreaMessages>;
}
