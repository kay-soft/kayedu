import { z } from "zod";

import { localeSchema } from "./auth";
import type { SlotConflictState } from "./room-set";

/**
 * The Approvals screen's schemas (M6/M7/M8 gap, closed at this milestone —
 * docs/00-master-product-spec.md §4.1 item 9). Both `ChangeRequest` and
 * `Reservation` decisions share the same shape: which row, resolved server-
 * side to `ctx.center.id`/`ctx.user.id` — the id alone, never a client-sent
 * center or actor.
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

export const approvalIdSchema = z.object({
  locale: localeSchema,
  id: recordId,
});

/**
 * Declining a teacher's class or session request (Y9, D-Y09): `block` —
 * "Block requests from this teacher", offered for a non-member only (the data
 * layer refuses it for a member).
 */
export const declineRequestSchema = approvalIdSchema.extend({
  block: z
    .string()
    .optional()
    .transform((value) => value === "on" || value === "true"),
});

export type ApprovalsActionState = SlotConflictState & {
  error?: string;
  /** F6 — a formatted date for `error` ("sessionFull": the first full session). */
  errorDate?: string;
  /** `cancelled` — a staff cancel of a confirmed booking (T7); `offerWithdrawn` — the branch took its version of a request back (AA14). */
  status?: "approved" | "declined" | "cancelled" | "offerWithdrawn";
  /** Y10 — what approving an end-class request did to the class's sessions. */
  classReport?: { outcome: "ended" | "deactivated"; deleted: number; kept: number; cancelled: number };
};

export const IDLE_APPROVALS_STATE: ApprovalsActionState = {};
