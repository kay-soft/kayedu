import type { NotificationKind, Prisma } from "@prisma/client";

// Relative imports on purpose — the gates run this module outside Next.
import { isIdsOnlyPayload } from "../notifications/kinds.ts";
import { queueNotificationEmails } from "../notify/email.ts";

/**
 * **The one writer of a notice** (W1, D-W12) — its own module since ADD2, so a
 * session's close can tell a parent without importing the whole inbox
 * (lib/db/notifications.ts, which re-exports it).
 */

export type NotificationInput = {
  userId: string;
  kind: NotificationKind;
  /** The branch the notice concerns — its access re-check. */
  centerId: string | null;
  payload: Record<string, string>;
  dedupeKey: string;
};

export class NotificationPayloadError extends Error {
  constructor(kind: NotificationKind) {
    super(`Notification payload for ${kind} must hold exactly its ids (D-W12) — never a name or text.`);
    this.name = "NotificationPayloadError";
  }
}

/**
 * Writes notices in the caller's transaction. Pass the event's own `tx`: the
 * notice commits with the event or not at all. A payload that is not exactly
 * its kind's ids is refused before the database's CHECK sees it.
 */
export async function notify(tx: Prisma.TransactionClient, inputs: NotificationInput[]): Promise<number> {
  if (inputs.length === 0) return 0;
  for (const input of inputs) {
    if (!isIdsOnlyPayload(input.kind, input.payload)) throw new NotificationPayloadError(input.kind);
  }
  const { count } = await tx.notification.createMany({
    data: inputs.map((input) => ({
      userId: input.userId,
      kind: input.kind,
      centerId: input.centerId,
      payload: input.payload,
      dedupeKey: input.dedupeKey,
    })),
    skipDuplicates: true,
  });
  // The email hook point (EMAIL_ENABLED, off): nothing is sent.
  queueNotificationEmails(inputs);
  return count;
}
