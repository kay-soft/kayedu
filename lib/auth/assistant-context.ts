import { cache } from "react";
import { getLocale } from "next-intl/server";
import type { User } from "@prisma/client";

import type { AssistantPermission } from "@/lib/assistant-catalog";
import { getCurrentUser } from "@/lib/auth/session";
import { getTeacherContexts, type TenantContext } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import {
  ASSISTANT_WORKSPACE_KEYS,
  assistantCan,
  assistantFloorAt,
  assistantWorkspaceFloor,
  resolveAssistantActing,
  type AssistantActing,
  type AssistantActingBranch,
  type AssistantActingWorkspace,
} from "@/lib/db/assistant-acting";
import { findEffectiveAssistantLink, type EffectiveAssistantLink } from "@/lib/db/assistants";
import { prisma } from "@/lib/db/client";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";

export type AssistantSession = { user: User; link: EffectiveAssistantLink };

/**
 * The assistant experience's gate (W7a, D-W36). The link is resolved **on the
 * server from the session's user and the route's teacherId** — never from a
 * posted id — and only an effective one counts: live, and the teacher premium
 * on this request (`findEffectiveAssistantLink`, D-W15). `null` means "not
 * yours": no link, a removed or left one, a lapsed teacher, or someone else's
 * teacher id; the route answers not-found for all of them alike.
 *
 * It resolves **no tenant context of the assistant's own**: an assistant is no
 * member of any branch and holds no centre permission (D-W36, D-W37 item 13).
 */
export const getAssistantSession = cache(async (teacherUserId: string): Promise<AssistantSession | null> => {
  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale: await getLocale() });
    throw new Error("redirect failed");
  }
  const link = await findEffectiveAssistantLink(prisma, { assistantUserId: user.id, teacherUserId, locale: await getLocale() });
  return link ? { user, link } : null;
});

/**
 * One of the teacher's branches the assistant may reach (W7b): the acting
 * branch, the **teacher's** `TenantContext` there (built for the teacher's own
 * membership, as for the teacher — `getTeacherContexts`), and the assistant's
 * read floor there (the stricter of the branch's teacher window and the
 * teacher's own `teacherHistoryDays`, D-W19).
 */
export type AssistantBranch = AssistantActingBranch & { ctx: TenantContext; floor: Date; zone: string };

/**
 * One of the teacher's PERSONAL workspaces the assistant may reach (W8d,
 * D-W41 items 9, 12): the acting workspace — from `resolveAssistantActing`,
 * i.e. from the teacher's id alone — and the assistant's read floor there
 * (the teacher's `teacherHistoryDays` only, D-W19). No `TenantContext`: every
 * workspace read takes the workspace's centre id, which comes from here.
 */
export type AssistantWorkspace = AssistantActingWorkspace & { floor: Date | null; zone: string };

export type AssistantScope = {
  user: User;
  link: EffectiveAssistantLink;
  acting: AssistantActing;
  /** The teacher's branches that allow assistants; a branch with the setting off is absent. */
  branches: AssistantBranch[];
  /** W8d: the teacher's own workspaces, exactly as `resolveAssistantActing` returned them. */
  workspaces: AssistantWorkspace[];
};

/**
 * The one way an assistant's scope is built (D-W37 items 1 and 13):
 * `resolveAssistantActing` first — the effective link, the teacher's branches
 * and (W8d) the teacher's workspaces — and only then the **teacher's**
 * contexts, one per branch it returned. Nothing is ever resolved from the
 * assistant's own identity: no relation, no Membership, no context
 * (`check:assistants`, statically).
 */
async function loadAssistantScope(user: User, teacherUserId: string, afterPremium = false): Promise<AssistantScope | null> {
  const acting =
    (await resolveAssistantActing(prisma, { assistantUserId: user.id, teacherUserId })) ??
    (afterPremium ? await resolveAssistantActing(prisma, { assistantUserId: user.id, teacherUserId, afterPremium }) : null);
  if (!acting) return null;
  const link = acting.link;
  const [contexts, locale] = await Promise.all([getTeacherContexts(acting.teacherUserId), getLocale()]);
  const now = new Date();
  const branches = acting.branches.flatMap((branch): AssistantBranch[] => {
    const ctx = contexts.find((candidate) => candidate.center.id === branch.centerId && !candidate.experienceDenied);
    if (!ctx) return [];
    // AA1: the branch's name in the page's language, for every assistant page.
    const centerName = branchName({ name: branch.centerName, nameEn: branch.centerNameEn ?? null }, locale);
    return [{ ...branch, centerName, ctx, floor: assistantFloorAt(acting, branch, now), zone: centreTimeZone(ctx.settings) }];
  });
  const workspaces = acting.workspaces.map((workspace): AssistantWorkspace => ({
    ...workspace,
    floor: assistantWorkspaceFloor(acting, workspace, now),
    zone: workspace.timezone,
  }));
  return { user, link, acting: { ...acting, branches: acting.branches.filter((b) => branches.some((x) => x.centerId === b.centerId)) }, branches, workspaces };
}

/**
 * The assistant pages' scope (W7b, D-W37 items 1 and 13), once per request:
 * the effective link and what it may do, re-resolved from the session's user
 * and the route's teacherId on every request. `null` = not-found for the page.
 */
export const getAssistantScope = cache(async (teacherUserId: string): Promise<AssistantScope | null> => {
  const session = await getAssistantSession(teacherUserId);
  if (!session) return null;
  return loadAssistantScope(session.user, teacherUserId);
});

/**
 * What is left once the teacher's premium has ended (BUG6, D-BUG6-11): Exams &
 * homework, for a later closing time and for deleting a draft. Only the shell,
 * the list and one exam's page ask for it, after `getAssistantScope` said no;
 * every other assistant page stays not-found. `null` while premium runs, so a
 * page can never pick it over the full scope.
 */
export const getAssistantScopeAfterPremium = cache(async (teacherUserId: string): Promise<AssistantScope | null> => {
  const user = await getCurrentUser();
  if (!user) return null;
  const scope = await loadAssistantScope(user, teacherUserId, true);
  return scope?.acting.afterPremium ? scope : null;
});

/**
 * The same scope for an assistant Server Action: `null` — the action answers
 * `forbidden`, never a redirect (the SEC-09 shape) — without a user, a valid
 * teacher id or an effective link.
 */
export async function assistantActionScope(teacherUserId: unknown): Promise<AssistantScope | null> {
  if (typeof teacherUserId !== "string" || teacherUserId.length === 0 || teacherUserId.length > 64) return null;
  const user = await getCurrentUser();
  return user ? loadAssistantScope(user, teacherUserId) : null;
}

/** `getAssistantScopeAfterPremium` for the two actions that outlive premium (extend, delete a draft): `null` = `forbidden`. */
export async function assistantActionScopeAfterPremium(teacherUserId: unknown): Promise<AssistantScope | null> {
  if (typeof teacherUserId !== "string" || teacherUserId.length === 0 || teacherUserId.length > 64) return null;
  return getAssistantScopeAfterPremium(teacherUserId);
}

/** `assistantCan` on the scope's acting — the one decision (D-W37 item 2). */
export function scopeCan(scope: AssistantScope, permission: AssistantPermission, centerId: string): boolean {
  return assistantCan(scope.acting, permission, centerId);
}

/** The branches where the assistant holds `permission`, in branch order. */
export function scopeBranches(scope: AssistantScope, permission: AssistantPermission): AssistantBranch[] {
  return scope.branches.filter((branch) => scopeCan(scope, permission, branch.centerId));
}

/** The workspaces where the assistant holds `permission` (W8d), in name order. */
export function scopeWorkspaces(scope: AssistantScope, permission: AssistantPermission): AssistantWorkspace[] {
  return scope.workspaces.filter((workspace) => scopeCan(scope, permission, workspace.centerId));
}

/** The workspaces the assistant may open at all: reading classes, or acting on sessions (W8d). */
export function scopeOpenWorkspaces(scope: AssistantScope): AssistantWorkspace[] {
  return scope.workspaces.filter((workspace) => ASSISTANT_WORKSPACE_KEYS.some((key) => scopeCan(scope, key, workspace.centerId)));
}

/**
 * The route's workspace among the ones the assistant may open, or null — a
 * workspace id is matched only against the teacher's own workspaces from the
 * scope, never looked up by itself (another teacher's id is not-found).
 */
export function scopeWorkspace(scope: AssistantScope, workspaceId: string): AssistantWorkspace | null {
  return scopeOpenWorkspaces(scope).find((workspace) => workspace.centerId === workspaceId) ?? null;
}

/** The branch an entity lives at among `branches` — a per-branch lookup, the first that finds it (U7). */
export async function findAtBranches<T>(
  branches: AssistantBranch[],
  lookup: (branch: AssistantBranch) => Promise<T | null | undefined>,
): Promise<{ branch: AssistantBranch; found: T } | null> {
  const results = await Promise.all(branches.map(async (branch) => ({ branch, found: await lookup(branch) })));
  const hit = results.find((result) => result.found !== null && result.found !== undefined);
  return hit ? { branch: hit.branch, found: hit.found as T } : null;
}
