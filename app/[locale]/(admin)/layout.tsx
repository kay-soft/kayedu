import type { ReactNode } from "react";

import { adminShell } from "@/app/[locale]/(admin)/admin-shell";
import { AppShell } from "@/components/shell/app-shell";
import { AreaMessages } from "@/components/shell/area-messages";
import { schedulePruneAfterResponse } from "@/lib/db/audit-prune-after";

/**
 * The platform admin — gate and shell data in `adminShell()`, shared with
 * Account settings (F2). Z10 (D-Z10 item 3): once the admin is let in, a read
 * of the console asks for the audit retention prune after the response.
 */
export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const frame = await adminShell();
  schedulePruneAfterResponse();
  return (
    <AreaMessages area="admin">
      <AppShell {...frame.props}>
        {frame.lead}
        {frame.replace ?? children}
      </AppShell>
    </AreaMessages>
  );
}
