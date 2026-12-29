import type { Prisma, PrismaClient, User } from "@prisma/client";

// Relative imports only: `npm run check:security` runs the cut-off rule and
// its writer outside Next, against the real database (the account.ts pattern).
import { writeAuditRow } from "../db/audit-row.ts";

/**
 * **The session cut-off (Y2, D-Y02).** One instant on the `User` row
 * (`sessionCutoffAt`) and, optionally, the one session allowed to survive it
 * (`sessionCutoffKeepId`, "keep this device"). A session signed in before the
 * cut-off — and not the kept one — is signed out on its next request:
 * `getAppIdentity` (`lib/auth/session.ts`) is the one place that asks
 * `isSessionCutOff`, on the shared auth path every experience, Server Action
 * and route handler passes through, and sends the browser to
 * `/[locale]/auth/session-ended`, which signs that session out (Supabase
 * scope "local"), clears its cookies and lands on `/login?reason=<key>`.
 *
 * The sign-in time is the access token's `amr` (authentication methods with
 * their timestamps): a token refresh renews `iat`, never `amr`, and the
 * `session_id` survives a refresh too — so both are stable for the life of a
 * session and are read from the verified token itself, with no second call.
 *
 * Roles and grants are **not** this mechanism: they already apply on the next
 * request (security fix 17, M12). This is for credentials and sessions only.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Why the sessions were cut — the login page's one-line notice (`Auth.sessionEnded.<key>`). */
export const SESSION_END_REASONS = ["signedOutEverywhere", "passwordChanged", "removedByAdmin", "roleChanged"] as const;
export type SessionEndReason = (typeof SESSION_END_REASONS)[number];

export function isSessionEndReason(value: unknown): value is SessionEndReason {
  return typeof value === "string" && (SESSION_END_REASONS as readonly string[]).includes(value);
}

/** The audit action every cut-off writes, on the same transaction (ids and enums only). */
export const SESSION_CUTOFF_ACTION = "user.sessions.cutoff";

/** What the server reads off a verified access token. */
export type SessionClaims = {
  /** The token's `sub` — the login's `authId`. */
  subject?: string | null;
  /** Supabase's `session_id` — the same for the whole life of a session. */
  sessionId: string | null;
  /** Epoch seconds: the earliest `amr` timestamp — when this session signed in. */
  signedInAt: number | null;
  /**
   * GO2 (D-GO2): epoch seconds — when this session was opened by an emailed link
   * (`recovery`, or `otp` for a token_hash link), or null. Only the
   * password-reset page reads it (`resetVisitOpen`, lib/auth/password-reset.ts).
   */
  openedByLinkAt?: number | null;
};

function base64UrlDecode(segment: string): string {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "=");
  return Buffer.from(padded, "base64").toString("utf8");
}

/**
 * The claims of an access token — a **local** decode, no network. Only call it
 * on a token the auth server has just verified (`getUser(token)` in
 * `lib/auth/session.ts`), or where an unverified one can only sign its holder
 * out (the session-ended route). A malformed token reads as no claims, which
 * `isSessionCutOff` treats as signed in before any cut-off (fail closed).
 */
export function readSessionClaims(accessToken: string | null | undefined): SessionClaims {
  const empty: SessionClaims = { subject: null, sessionId: null, signedInAt: null };
  const payload = accessToken?.split(".")[1];
  if (!payload) return empty;
  try {
    const claims = JSON.parse(base64UrlDecode(payload)) as { sub?: unknown; session_id?: unknown; amr?: unknown };
    const subject = typeof claims.sub === "string" && claims.sub ? claims.sub : null;
    const sessionId = typeof claims.session_id === "string" && claims.session_id ? claims.session_id : null;
    const stamps = Array.isArray(claims.amr)
      ? claims.amr
          .map((entry) => (entry && typeof entry === "object" ? (entry as { timestamp?: unknown }).timestamp : null))
          .filter((stamp): stamp is number => typeof stamp === "number" && Number.isFinite(stamp))
      : [];
    const linkStamps = (Array.isArray(claims.amr) ? claims.amr : [])
      .filter((entry) => ["recovery", "otp"].includes((entry as { method?: string } | null)?.method ?? ""))
      .map((entry) => (entry as { timestamp?: unknown }).timestamp)
      .filter((stamp): stamp is number => typeof stamp === "number" && Number.isFinite(stamp));
    return {
      subject,
      sessionId,
      signedInAt: stamps.length > 0 ? Math.min(...stamps) : null,
      openedByLinkAt: linkStamps.length > 0 ? Math.max(...linkStamps) : null,
    };
  } catch {
    return empty;
  }
}

export type CutoffFields = Pick<User, "sessionCutoffAt" | "sessionCutoffKeepId">;

/**
 * Whether this session is past the cut-off: signed in (in whole seconds, the
 * precision of `amr`) before the cut-off's second, and not the kept session.
 * No cut-off, no refusal. A token without a readable sign-in time is refused
 * once a cut-off exists — unless it is the kept session.
 */
export function isSessionCutOff(user: CutoffFields, claims: SessionClaims): boolean {
  if (!user.sessionCutoffAt) return false;
  if (user.sessionCutoffKeepId && claims.sessionId === user.sessionCutoffKeepId) return false;
  if (claims.signedInAt === null) return true;
  return claims.signedInAt < Math.floor(user.sessionCutoffAt.getTime() / 1000);
}

/**
 * **The one writer of a cut-off.** Sets `sessionCutoffAt` (now) and the kept
 * session (or none), and writes the audited `user.sessions.cutoff` row with
 * it — pass the change's own transaction (Account's password change and
 * "Sign out of all other devices" do). Ids and enums only: `trigger` is a
 * `SessionEndReason`, `keptCurrent` a boolean.
 */
export async function setSessionCutoff(
  db: Db,
  input: {
    userId: string;
    actorUserId: string;
    /** The session that survives ("this device"), or null for none. */
    keepSessionId: string | null;
    reason: SessionEndReason;
    now?: Date;
  },
): Promise<Date> {
  const at = input.now ?? new Date();
  await db.user.update({
    where: { id: input.userId },
    data: { sessionCutoffAt: at, sessionCutoffKeepId: input.keepSessionId },
  });
  await writeAuditRow(db, {
    centerId: null,
    actorUserId: input.actorUserId,
    action: SESSION_CUTOFF_ACTION,
    entityType: "User",
    entityId: input.userId,
    after: { trigger: input.reason, keptCurrent: input.keepSessionId !== null },
  });
  return at;
}

/**
 * **For Y19** — a platform admin's "Sign out everywhere" and a ban: every
 * session of this person ends, none is kept, and the login page says
 * "removedByAdmin". Built now so Y19 only wires a button to it.
 */
export function endEverySession(
  db: Db,
  input: { userId: string; actorUserId: string; now?: Date },
): Promise<Date> {
  return setSessionCutoff(db, { ...input, keepSessionId: null, reason: "removedByAdmin" });
}

/**
 * The reason for the latest cut-off, from its own audit row — read only on the
 * way out (the session-ended route), never on an ordinary request. An unknown
 * or missing row reads as "signedOutEverywhere".
 */
export async function latestSessionEndReason(db: Db, userId: string): Promise<SessionEndReason> {
  const row = await db.auditLog.findFirst({
    where: { action: SESSION_CUTOFF_ACTION, entityType: "User", entityId: userId },
    orderBy: { createdAt: "desc" },
    select: { after: true },
  });
  const trigger = row?.after && typeof row.after === "object" && !Array.isArray(row.after)
    ? (row.after as Record<string, unknown>).trigger
    : null;
  return isSessionEndReason(trigger) ? trigger : "signedOutEverywhere";
}
