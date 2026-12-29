import { z } from "zod";

// Relative imports on purpose, like the other validation modules: the gates
// (`npm run check:workspaces`) parse through the real schemas.
import { localeSchema } from "./auth.ts";

/**
 * AA10 (T33, D-AA10-5 … D-AA10-9): workspace registration links. Inputs only —
 * no schema carries a user id: the teacher and the joining account are always
 * the session's. The token's shape is decided by the writer
 * (`lib/db/workspace-join-links.ts`), so a malformed one gets the one generic
 * answer there. Messages are i18n keys under `WorkspaceJoinLinks.errors` (the
 * teacher) and `JoinLink.errors` (the joining account).
 */

const id = z.string().trim().min(1).max(64);

/** How long a new link works (BUG8, D-BUG8-8): a day or a week — never past the class's end or the session's start. */
export const JOIN_LINK_DURATIONS = ["1d", "7d"] as const;
export type JoinLinkDuration = (typeof JOIN_LINK_DURATIONS)[number];

/** "Share registration link" on a class page or a session page — exactly one target. */
export const workspaceJoinLinkCreateSchema = z
  .object({
    locale: localeSchema,
    workspaceId: id,
    classId: id.optional(),
    sessionId: id.optional(),
    duration: z.enum(JOIN_LINK_DURATIONS, { message: "duration" }),
  })
  .refine((value) => Boolean(value.classId) !== Boolean(value.sessionId), { message: "notFound" });

export const workspaceJoinLinkRevokeSchema = z.object({
  locale: localeSchema,
  workspaceId: id,
  linkId: id,
  /** Where the control lives, to refresh that page. */
  classId: id.optional(),
  sessionId: id.optional(),
});

/** The teacher's Share / Revoke. `token` is set exactly once — on the answer that created it. */
export type WorkspaceJoinLinkActionState = {
  error?: string;
  status?: "created" | "revoked";
  /** The plaintext token, 24 URL-safe characters, only on `created`. */
  token?: string;
  /** ISO instant the new link stops working, only on `created`. */
  expiresAt?: string;
};

export const IDLE_WORKSPACE_JOIN_LINK_STATE: WorkspaceJoinLinkActionState = {};

/** The joining account's Register: the token from the page's path, and what they chose. */
export const joinLinkRegisterSchema = z.object({
  locale: localeSchema,
  token: z.string().trim().min(1).max(64),
  choice: z.enum(["session", "enroll", "oneSession"]),
  sessionId: id.optional(),
});

export type JoinLinkState = {
  error?: string;
  status?: "booked" | "enrolled";
};

export const IDLE_JOIN_LINK_STATE: JoinLinkState = {};
