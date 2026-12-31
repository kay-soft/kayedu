import { createHash, randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: `npm run check:workspaces` runs this module
// directly, outside the Next.js runtime (the lib/db/workspaces.ts reasoning).
// The client is injected.
import { requireEmailConfirmation } from "../auth/auth-config.ts";
import { isPremium } from "../auth/premium.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { addDays, centreTimeZone, dateKey, hasSessionStarted, parseTimeToMinutes, todayInTimezone, zonedDateTimeToUtc } from "../scheduling.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notify, workspaceTeacherNames } from "./notifications.ts";
import { ensureStudentProfile } from "./reservations.ts";
import { linkBookSession, type LinkBookingError } from "./session-bookings.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import type { JoinLinkDuration } from "../validation/workspace-join-links.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { enrolProfileInClass } from "./workspace-students.ts";
import { LIVE_WORKSPACE, authorizeWrite, resolveWorkspaceAccess, workspaceCan, type WorkspaceAuthError } from "./workspaces.ts";

/**
 * Workspace registration links (AA10, T33, D-AA10-5 … D-AA10-9; docs/02 §18)
 * — the only writer of a **workspace's** `WorkspaceJoinLink`, and the one place
 * its rules live. ADD6 (D-ADD6-8): a link to a class at a branch is
 * `lib/db/private-join-links.ts`, which shares the token, the durations, the
 * account checks and the class rules below. Neither finds the other's links.
 *
 * 1. **The teacher side.** "Share registration link" on one of their
 *    workspace's own classes or sessions needs what a workspace student write
 *    needs: `authorizeWrite` (owner, `workspace.students.manage`, premium now,
 *    not archived). The link is `/{locale}/join/<token>` — 24 URL-safe
 *    characters (18 random bytes), shown once, **only its sha256 stored**. It
 *    works until `expiresAt`: 1 day or 7 days (BUG8, D-BUG8-8), and never past
 *    the session's start or the end of the class's last day. A link made before
 *    BUG8 could last until then and keeps the date it was given.
 *    **Revoke reduces access**: ownership and the capability only — no
 *    premium, archived or not (the D-W37 / W10 precedent). Many people may
 *    join through one link. Audited `workspace.joinLink.create|revoke`, ids
 *    and the expiry only — never the token.
 * 2. **Opening a link** (`/join/<token>`) needs a signed-in account with a
 *    login (a confirmed email under `REQUIRE_EMAIL_CONFIRMATION`). Every open
 *    and every Register is counted per account **before** anything is looked
 *    up (`workspaceJoinLinkPerUser`); a Register also counts per link
 *    (`workspaceJoinLinkPerLink`). Unknown, expired, revoked, a workspace
 *    archived or its owner no longer premium, a class ended or deactivated, a
 *    session started, cancelled, closed or moved: **one answer**
 *    (`invalidLink`). The workspace's own owner is refused (`ownWorkspace`),
 *    and so is a student the teacher blocked — either `StudentBlock` scope, the
 *    teacher or the class (`blocked`).
 * 3. **Register is one transaction**: the link re-read; the account's profile
 *    in the workspace found, or created **for the account itself** — a linked
 *    profile seeded from it (names, phone, grade and system;
 *    `ensureStudentProfile`, the branches' own self-service writer), never a
 *    placeholder; then a session link books that session (`linkBookSession`,
 *    CONFIRMED, no money — they pay at the session as today), and a class link
 *    either enrolls them (`enrolProfileInClass`, the workspace's enrol body —
 *    the seat limit respected) or books the one upcoming class session they
 *    chose. Audited `workspace.join` (ids only), and the owner is told
 *    (`WORKSPACE_JOINED`, `{ studentProfileId }`).
 * 4. **No phone is matched and nothing is moved**: the link names the
 *    account by who opened it, never by a phone (CLAUDE.md rule 4). A profile
 *    the teacher typed for the same person stays where it is.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const STUDENTS = "workspace.students.manage" as const;

export const WORKSPACE_JOIN_AUDIT = {
  create: "workspace.joinLink.create",
  revoke: "workspace.joinLink.revoke",
  join: "workspace.join",
} as const;

/** A link token: 18 random bytes in base64url — exactly 24 URL-safe characters. */
export const JOIN_TOKEN_LENGTH = 24;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24}$/;

/** At most this many upcoming sessions are offered for "Just this one session". */
export const JOIN_SESSION_CHOICES = 12;

export const JOIN_LINK_MS: Record<JoinLinkDuration, number> = { "1d": 86_400_000, "7d": 7 * 86_400_000 };

export function generateJoinToken(): string {
  return randomBytes(18).toString("base64url");
}

export function hashJoinToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A token as posted or in the path, if it has the right shape; otherwise null. */
export function normalizeJoinToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim();
  return TOKEN_PATTERN.test(token) ? token : null;
}

/** A link can be used: not revoked, and `expiresAt` strictly after now. */
export function isJoinLinkUsable(link: { revokedAt: Date | null; expiresAt: Date }, now: Date): boolean {
  return link.revokedAt === null && link.expiresAt.getTime() > now.getTime();
}

// ── What a link points at ───────────────────────────────────────────────────

const LABEL = { select: { nameAr: true, nameEn: true } } as const;

const SESSION_TARGET_SELECT = {
  id: true,
  date: true,
  startTime: true,
  endTime: true,
  status: true,
  closedAt: true,
  rescheduledToId: true,
  timezone: true,
  title: true,
  priceSnapshot: true,
  classGroupId: true,
  subject: LABEL,
  grade: LABEL,
  educationSystem: LABEL,
  classGroup: { select: { id: true, active: true, price: true, teacherId: true, subject: LABEL, grade: LABEL, educationSystem: LABEL } },
} satisfies Prisma.SessionSelect;

export const CLASS_TARGET_SELECT = {
  id: true,
  active: true,
  price: true,
  teacherId: true,
  startDate: true,
  endDate: true,
  subject: LABEL,
  grade: LABEL,
  educationSystem: LABEL,
  schedules: { select: { dayOfWeek: true, startTime: true, endTime: true }, orderBy: [{ dayOfWeek: "asc" as const }, { startTime: "asc" as const }] },
} satisfies Prisma.ClassGroupSelect;

type SessionTarget = Prisma.SessionGetPayload<{ select: typeof SESSION_TARGET_SELECT }>;
type ClassTarget = Prisma.ClassGroupGetPayload<{ select: typeof CLASS_TARGET_SELECT }>;

/** A session still open to register for: scheduled, not closed or moved, not started, its class (if any) active. */
function sessionOpen(session: SessionTarget, now: Date, zone: string): boolean {
  return (
    session.status === "SCHEDULED" &&
    session.closedAt === null &&
    session.rescheduledToId === null &&
    (session.classGroup?.active ?? true) &&
    !hasSessionStarted(session, now, session.timezone ?? zone)
  );
}

/** A class still open to register for: active, and its last day not over. */
export function classOpen(classGroup: Pick<ClassTarget, "active" | "endDate">, now: Date, zone: string): boolean {
  return classGroup.active && classGroup.endDate.getTime() >= todayInTimezone(zone, now).getTime();
}

/** The latest a link can work: the session's start, or the end of the class's last day (midnight after it), in its zone. */
export function latestExpiry(target: { session: SessionTarget } | { classGroup: Pick<ClassTarget, "endDate"> }, zone: string): Date {
  if ("session" in target) {
    return zonedDateTimeToUtc(dateKey(target.session.date), parseTimeToMinutes(target.session.startTime), target.session.timezone ?? zone);
  }
  return zonedDateTimeToUtc(dateKey(addDays(target.classGroup.endDate, 1)), 0, zone);
}

async function workspaceZone(db: Db, centerId: string): Promise<string> {
  const settings = await db.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } });
  return centreTimeZone(settings);
}

// ── The teacher's side ──────────────────────────────────────────────────────

export type CreateJoinLinkResult =
  | { ok: true; token: string; linkId: string; expiresAt: Date }
  | { ok: false; error: WorkspaceAuthError | "rateLimited" | "sessionUnavailable" | "classInactive" };

/**
 * "Share registration link" (D-AA10-5): a new link to one of the workspace's
 * own classes or sessions — the token returned once, never stored. Counted on
 * the teacher's share-code limit (`workspaceShareCodePerUser` — links and
 * codes, made per teacher).
 */
export async function createWorkspaceJoinLink(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  target: { classGroupId: string } | { sessionId: string },
  options: { duration: JoinLinkDuration; now?: Date },
): Promise<CreateJoinLinkResult> {
  const now = options.now ?? new Date();
  const gate = await authorizeWrite(db, actorUserId, workspaceId, STUDENTS, now);
  if (!gate.ok) return gate;
  if (!(await checkRateLimits([{ name: "workspaceShareCodePerUser", key: actorUserId }]))) return { ok: false, error: "rateLimited" };

  return db.$transaction(async (tx): Promise<CreateJoinLinkResult> => {
    const again = await authorizeWrite(tx, actorUserId, workspaceId, STUDENTS, now);
    if (!again.ok) return again;
    const centerId = again.access.centerId;
    const zone = await workspaceZone(tx, centerId);
    let latest: Date;
    if ("sessionId" in target) {
      const session = await tx.session.findFirst({ where: scopedWhere(centerId, { id: target.sessionId }), select: SESSION_TARGET_SELECT });
      if (!session) return { ok: false, error: "notFound" };
      if (!sessionOpen(session, now, zone)) return { ok: false, error: "sessionUnavailable" };
      latest = latestExpiry({ session }, zone);
    } else {
      const classGroup = await tx.classGroup.findFirst({ where: scopedWhere(centerId, { id: target.classGroupId }), select: CLASS_TARGET_SELECT });
      if (!classGroup) return { ok: false, error: "notFound" };
      if (!classOpen(classGroup, now, zone)) return { ok: false, error: "classInactive" };
      latest = latestExpiry({ classGroup }, zone);
    }
    const chosen = new Date(now.getTime() + JOIN_LINK_MS[options.duration]);
    const expiresAt = chosen < latest ? chosen : latest;

    const token = generateJoinToken();
    const link = await tx.workspaceJoinLink.create({
      data: {
        centerId,
        classGroupId: "classGroupId" in target ? target.classGroupId : null,
        sessionId: "sessionId" in target ? target.sessionId : null,
        createdByUserId: actorUserId,
        codeHash: hashJoinToken(token),
        expiresAt,
      },
      select: { id: true, expiresAt: true },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: WORKSPACE_JOIN_AUDIT.create,
      entityType: "WorkspaceJoinLink",
      entityId: link.id,
      after: {
        classGroupId: "classGroupId" in target ? target.classGroupId : null,
        sessionId: "sessionId" in target ? target.sessionId : null,
        expiresAt: link.expiresAt.toISOString(),
      },
    });
    return { ok: true, token, linkId: link.id, expiresAt: link.expiresAt };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type RevokeJoinLinkResult = { ok: true } | { ok: false; error: "notFound" | "forbidden" };

/** Revoke (reduces access): ownership and the capability — no premium, archived or not. Audited. */
export async function revokeWorkspaceJoinLink(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  linkId: string,
  now: Date = new Date(),
): Promise<RevokeJoinLinkResult> {
  const access = await resolveWorkspaceAccess(db, actorUserId, workspaceId);
  if (!access) return { ok: false, error: "notFound" };
  if (!workspaceCan({ workspace: access }, STUDENTS)) return { ok: false, error: "forbidden" };
  return db.$transaction(async (tx): Promise<RevokeJoinLinkResult> => {
    const revoked = await tx.workspaceJoinLink.updateMany({
      where: scopedWhere(access.centerId, { id: linkId, revokedAt: null }),
      data: { revokedAt: now },
    });
    if (revoked.count !== 1) return { ok: false, error: "notFound" };
    await writeAuditRow(tx, {
      centerId: access.centerId,
      actorUserId,
      action: WORKSPACE_JOIN_AUDIT.revoke,
      entityType: "WorkspaceJoinLink",
      entityId: linkId,
    });
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type ActiveJoinLink = { id: string; createdAt: Date; expiresAt: Date };

/** The class's or session's links that still work — the teacher's list (never a token: none is stored). */
export async function activeJoinLinks(
  db: Db,
  centerId: string,
  target: { classGroupId: string } | { sessionId: string },
  now: Date = new Date(),
): Promise<ActiveJoinLink[]> {
  return db.workspaceJoinLink.findMany({
    where: scopedWhere(centerId, { ...target, revokedAt: null, expiresAt: { gt: now } }),
    select: { id: true, createdAt: true, expiresAt: true },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
}

// ── The joining account's side (/join/<token>) ──────────────────────────────

export type JoinLinkError = "rateLimited" | "forbidden" | "unverified" | "invalidLink" | "ownWorkspace" | "blocked";

type JoinContext = { userId: string; token: unknown; now?: Date; locale?: string };

/** The account checks and the per-account count, before any link is looked up. */
export async function joinerGate(db: Db, userId: string): Promise<"rateLimited" | "forbidden" | "unverified" | null> {
  if (!(await checkRateLimits([{ name: "workspaceJoinLinkPerUser", key: userId }]))) return "rateLimited";
  const user = await db.user.findUnique({ where: { id: userId }, select: { authId: true, emailVerifiedAt: true } });
  if (!user || !user.authId) return "forbidden";
  if (requireEmailConfirmation() && user.emailVerifiedAt === null) return "unverified";
  return null;
}

const LINK_SELECT = {
  id: true,
  centerId: true,
  classGroupId: true,
  sessionId: true,
  revokedAt: true,
  expiresAt: true,
  center: {
    select: {
      name: true,
      color: true,
      archivedAt: true,
      organization: { select: { ownerUserId: true, owner: { select: { premiumFrom: true, premiumUntil: true } } } },
    },
  },
} satisfies Prisma.WorkspaceJoinLinkSelect;

type LinkRow = Prisma.WorkspaceJoinLinkGetPayload<{ select: typeof LINK_SELECT }>;

/** The link a token names, if it is usable in a writable workspace now — else null (one answer for every reason). */
async function usableLink(db: Db, token: unknown, now: Date): Promise<LinkRow | null> {
  const normalized = normalizeJoinToken(token);
  if (!normalized) return null;
  const row = await db.workspaceJoinLink.findFirst({
    where: { codeHash: hashJoinToken(normalized), center: LIVE_WORKSPACE },
    select: LINK_SELECT,
  });
  if (!row || !isJoinLinkUsable(row, now)) return null;
  // The workspace must still take registrations: not archived, its owner premium now (D-W15, D-W28).
  const owner = row.center.organization.owner;
  if (row.center.archivedAt || !owner || !isPremium(owner, now)) return null;
  return row;
}

/** Both StudentBlock scopes: the workspace's teacher, and the class (a class link's, or a class session's). */
async function isBlocked(db: Db, centerId: string, studentUserId: string, teacherUserId: string, classGroupId: string | null): Promise<boolean> {
  const count = await db.studentBlock.count({
    where: scopedWhere(centerId, {
      blockedUserId: studentUserId,
      OR: [
        { scope: "TEACHER" as const, refId: teacherUserId },
        ...(classGroupId ? [{ scope: "CLASS" as const, refId: classGroupId }] : []),
      ],
    }),
  });
  return count > 0;
}

type ResolvedTarget =
  | { kind: "session"; session: SessionTarget; zone: string }
  | { kind: "class"; classGroup: ClassTarget; zone: string };

async function resolveTarget(db: Db, link: LinkRow, now: Date): Promise<ResolvedTarget | null> {
  const zone = await workspaceZone(db, link.centerId);
  if (link.sessionId) {
    const session = await db.session.findFirst({ where: scopedWhere(link.centerId, { id: link.sessionId }), select: SESSION_TARGET_SELECT });
    return session && sessionOpen(session, now, zone) ? { kind: "session", session, zone } : null;
  }
  if (link.classGroupId) {
    const classGroup = await db.classGroup.findFirst({ where: scopedWhere(link.centerId, { id: link.classGroupId }), select: CLASS_TARGET_SELECT });
    return classGroup && classOpen(classGroup, now, zone) ? { kind: "class", classGroup, zone } : null;
  }
  return null;
}

/** The refusals that depend on the account (re-checked inside Register). */
async function accountRefusal(db: Db, link: LinkRow, target: ResolvedTarget, userId: string): Promise<JoinLinkError | null> {
  const ownerUserId = link.center.organization.ownerUserId;
  if (!ownerUserId) return "invalidLink";
  if (ownerUserId === userId) return "ownWorkspace";
  const classGroupId = target.kind === "class" ? target.classGroup.id : target.session.classGroupId;
  if (await isBlocked(db, link.centerId, userId, ownerUserId, classGroupId)) return "blocked";
  const profile = await db.studentProfile.findFirst({ where: scopedWhere(link.centerId, { userId }), select: { active: true } });
  // A student the teacher deactivated in the workspace cannot register themselves back in.
  if (profile && !profile.active) return "blocked";
  return null;
}

/** An upcoming class session the joining account may pick for "Just this one session". */
export type JoinSessionChoice = { id: string; date: Date; startTime: string; endTime: string; booked: boolean };

export type JoinLinkPreview = {
  ok: true;
  workspaceName: string;
  workspaceColor: string | null;
  teacherName: string | null;
  /** Piastres per session. */
  price: number;
  timeZone: string;
  labels: { subject: { nameAr: string; nameEn: string } | null; grade: { nameAr: string; nameEn: string } | null; educationSystem: { nameAr: string; nameEn: string } | null; title: string | null };
} & (
  | { kind: "session"; session: { id: string; date: Date; startTime: string; endTime: string }; alreadyBooked: boolean; alreadyEnrolled: boolean }
  | {
      kind: "class";
      classGroup: { id: string; startDate: Date; endDate: Date; slots: { dayOfWeek: number; startTime: string; endTime: string }[] };
      alreadyEnrolled: boolean;
      sessions: JoinSessionChoice[];
    }
);

/**
 * Step one (the page): what the link registers for — the workspace, its
 * teacher (their own record there), the class or session, its times and
 * price — and where the account already stands. Writes nothing; the open
 * counts against the account's limit.
 */
export async function previewJoinLink(db: PrismaClient, input: JoinContext): Promise<JoinLinkPreview | { ok: false; error: JoinLinkError }> {
  const now = input.now ?? new Date();
  const refused = await joinerGate(db, input.userId);
  if (refused) return { ok: false, error: refused };
  const link = await usableLink(db, input.token, now);
  if (!link) return { ok: false, error: "invalidLink" };
  const target = await resolveTarget(db, link, now);
  if (!target) return { ok: false, error: "invalidLink" };
  const blocked = await accountRefusal(db, link, target, input.userId);
  if (blocked) return { ok: false, error: blocked };

  const centerId = link.centerId;
  const teachers = await workspaceTeacherNames(db, [centerId], input.locale ?? "en");
  const profile = await db.studentProfile.findFirst({ where: scopedWhere(centerId, { userId: input.userId }), select: { id: true } });
  const base = {
    ok: true as const,
    workspaceName: link.center.name,
    workspaceColor: link.center.color,
    teacherName: teachers.get(centerId) ?? null,
    timeZone: target.zone,
  };

  if (target.kind === "session") {
    const { session } = target;
    const classGroupId = session.classGroupId;
    const [booking, enrollment] = await Promise.all([
      db.sessionBooking.count({ where: scopedWhere(centerId, { sessionId: session.id, studentId: input.userId, status: { in: ["PENDING" as const, "CONFIRMED" as const] } }) }),
      profile && classGroupId
        ? db.enrollment.count({ where: scopedWhere(centerId, { classGroupId, studentProfileId: profile.id, status: { in: ["ACTIVE" as const, "BLOCKED" as const] } }) })
        : Promise.resolve(0),
    ]);
    return {
      ...base,
      kind: "session",
      price: session.priceSnapshot ?? session.classGroup?.price ?? 0,
      labels: {
        subject: session.classGroup?.subject ?? session.subject,
        grade: session.classGroup?.grade ?? session.grade,
        educationSystem: session.classGroup?.educationSystem ?? session.educationSystem,
        title: session.title,
      },
      session: { id: session.id, date: session.date, startTime: session.startTime, endTime: session.endTime },
      alreadyBooked: booking > 0,
      alreadyEnrolled: enrollment > 0,
    };
  }

  const { classGroup } = target;
  const today = todayInTimezone(target.zone, now);
  const [enrollment, upcoming] = await Promise.all([
    profile
      ? db.enrollment.count({ where: scopedWhere(centerId, { classGroupId: classGroup.id, studentProfileId: profile.id, status: { in: ["ACTIVE" as const, "BLOCKED" as const] } }) })
      : Promise.resolve(0),
    db.session.findMany({
      where: scopedWhere(centerId, {
        classGroupId: classGroup.id,
        status: "SCHEDULED" as const,
        closedAt: null,
        rescheduledToId: null,
        date: { gte: today },
      }),
      select: { id: true, date: true, startTime: true, endTime: true, timezone: true },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
      take: JOIN_SESSION_CHOICES + 4,
    }),
  ]);
  const open = upcoming.filter((session) => !hasSessionStarted(session, now, session.timezone ?? target.zone)).slice(0, JOIN_SESSION_CHOICES);
  const booked = open.length
    ? new Set(
        (
          await db.sessionBooking.findMany({
            where: scopedWhere(centerId, { sessionId: { in: open.map((session) => session.id) }, studentId: input.userId, status: { in: ["PENDING" as const, "CONFIRMED" as const] } }),
            select: { sessionId: true },
          })
        ).map((row) => row.sessionId),
      )
    : new Set<string>();
  return {
    ...base,
    kind: "class",
    price: classGroup.price,
    labels: { subject: classGroup.subject, grade: classGroup.grade, educationSystem: classGroup.educationSystem, title: null },
    classGroup: { id: classGroup.id, startDate: classGroup.startDate, endDate: classGroup.endDate, slots: classGroup.schedules },
    alreadyEnrolled: enrollment > 0,
    sessions: open.map((session) => ({ id: session.id, date: session.date, startTime: session.startTime, endTime: session.endTime, booked: booked.has(session.id) })),
  };
}

export type JoinChoice = { kind: "session" } | { kind: "enroll" } | { kind: "oneSession"; sessionId: string };

export type JoinThroughLinkResult =
  | { ok: true; centerId: string; studentProfileId: string; profileCreated: boolean; outcome: "booked" | "enrolled" }
  | { ok: false; error: JoinLinkError | "wrongChoice" | "studentInactive" | "classFull" | "busy" | LinkBookingError };

/** Thrown inside Register to roll back a profile made for a registration that was then refused. */
// No TypeScript parameter property: the gates run this module under Node's strip-only
// TypeScript, which refuses one (ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX).
class JoinRefused extends Error {
  readonly code: Exclude<JoinThroughLinkResult, { ok: true }>["error"];
  constructor(code: Exclude<JoinThroughLinkResult, { ok: true }>["error"]) {
    super(code);
    this.code = code;
  }
}

/**
 * Step two, after Register: one transaction — the link and every refusal
 * re-checked, the per-link count, the account's profile found or made for
 * the account itself, then the booking or the enrolment, `workspace.join`
 * audited and the teacher told. Any refusal after the profile was made rolls
 * it back with everything else.
 */
export async function joinThroughLink(
  db: PrismaClient,
  input: JoinContext & { choice: JoinChoice },
): Promise<JoinThroughLinkResult> {
  const now = input.now ?? new Date();
  const refused = await joinerGate(db, input.userId);
  if (refused) return { ok: false, error: refused };
  const found = await usableLink(db, input.token, now);
  if (!found) return { ok: false, error: "invalidLink" };
  if (!(await checkRateLimits([{ name: "workspaceJoinLinkPerLink", key: found.id }]))) return { ok: false, error: "rateLimited" };

  try {
    return await db.$transaction(async (tx): Promise<JoinThroughLinkResult> => {
      const link = await tx.workspaceJoinLink.findFirst({ where: { id: found.id, center: LIVE_WORKSPACE }, select: LINK_SELECT });
      if (!link || !(await usableLink(tx, input.token, now))) return { ok: false, error: "invalidLink" };
      const target = await resolveTarget(tx, link, now);
      if (!target) return { ok: false, error: "invalidLink" };
      const blocked = await accountRefusal(tx, link, target, input.userId);
      if (blocked) return { ok: false, error: blocked };

      const choice = input.choice;
      if (target.kind === "session" && choice.kind !== "session") return { ok: false, error: "wrongChoice" };
      if (target.kind === "class" && choice.kind === "session") return { ok: false, error: "wrongChoice" };

      const centerId = link.centerId;
      const before = await tx.studentProfile.findFirst({ where: scopedWhere(centerId, { userId: input.userId }), select: { id: true } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId } });
      const profile = await ensureStudentProfile(tx, centerId, user);
      if (!profile.active) return { ok: false, error: "studentInactive" };

      let outcome: "booked" | "enrolled";
      let sessionId: string | null = null;
      if (target.kind === "class" && choice.kind === "enroll") {
        const enrolled = await enrolProfileInClass(tx, centerId, target.classGroup.id, profile.id);
        if (!enrolled.ok) {
          const error = enrolled.error;
          throw new JoinRefused(
            error === "alreadyEnrolled" || error === "classFull" || error === "sessionFull"
              ? error
              : error === "studentInactive"
                ? "studentInactive"
                : "invalidLink",
          );
        }
        outcome = "enrolled";
      } else {
        sessionId = target.kind === "session" ? target.session.id : choice.kind === "oneSession" ? choice.sessionId : null;
        if (!sessionId) throw new JoinRefused("wrongChoice");
        if (target.kind === "class") {
          // "Just this one session": one of this class's own sessions.
          const own = await tx.session.count({ where: scopedWhere(centerId, { id: sessionId, classGroupId: target.classGroup.id }) });
          if (own !== 1) throw new JoinRefused("wrongChoice");
        }
        const booked = await linkBookSession(tx, { centerId, sessionId, studentProfileId: profile.id, studentUserId: input.userId, now });
        if (!booked.ok) throw new JoinRefused(booked.error);
        outcome = "booked";
      }

      await writeAuditRow(tx, {
        centerId,
        actorUserId: input.userId,
        action: WORKSPACE_JOIN_AUDIT.join,
        entityType: "WorkspaceJoinLink",
        entityId: link.id,
        after: {
          studentProfileId: profile.id,
          profileCreated: before === null,
          outcome,
          classGroupId: target.kind === "class" ? target.classGroup.id : target.session.classGroupId,
          sessionId,
        },
      });
      const ownerUserId = link.center.organization.ownerUserId!;
      await notify(tx, [
        {
          userId: ownerUserId,
          kind: "WORKSPACE_JOINED",
          centerId,
          payload: { studentProfileId: profile.id },
          dedupeKey: dedupeKeys.workspaceJoined(profile.id, now),
        },
      ]);
      return { ok: true, centerId, studentProfileId: profile.id, profileCreated: before === null, outcome };
    }, WRITE_TRANSACTION_OPTIONS);
  } catch (error) {
    if (error instanceof JoinRefused) return { ok: false, error: error.code };
    // Two Registers at once: the (userId, centerId) key let one profile in — try again.
    if (error instanceof Object && "code" in error && (error as { code?: string }).code === "P2002") return { ok: false, error: "busy" };
    throw error;
  }
}
