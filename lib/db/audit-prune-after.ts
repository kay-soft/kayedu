import { after } from "next/server";

import { maybePruneAuditLog } from "@/lib/db/audit-prune";
import { prisma } from "@/lib/db/client";

/**
 * Z10 (D-Z10 item 3): asks for the audit retention prune once the response
 * has been sent (`after` — the page never waits on it, and a failure never
 * reaches it). Called by the admin console's layout and the branch Audit
 * trail page, after their own access checks. `maybePruneAuditLog` decides
 * whether a prune is due (over 24 hours since the last one) and never throws.
 */
export function schedulePruneAfterResponse(): void {
  after(async () => {
    await maybePruneAuditLog(prisma);
  });
}
