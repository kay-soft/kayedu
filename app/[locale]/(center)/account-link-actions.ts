"use server";

import { revalidatePath } from "next/cache";

import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import {
  isPrivateStudentHere,
  linkAccountByHand,
  parseAccountLookup,
  previewAccountForLink,
  unlinkAccount,
  type LinkRelation,
} from "@/lib/db/account-link";
import { prisma } from "@/lib/db/client";
import { scoped, type ScopedDb } from "@/lib/db/scoped";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import {
  linkAccountSchema,
  unlinkAccountSchema,
  type AccountLinkActionState,
} from "@/lib/validation/account-link";

/**
 * Z13 (D-Z13 decision 4): staff fix an account link by hand — **Unlink** and
 * **Link to an account** on a student's or teacher's page. Authorised by the
 * page's own matrix action (`student.manage` / `teacher.manage`, rule 6 — no
 * role check); the record is resolved through this branch's scope, so a record
 * of another centre is "not found". The data layer
 * (`lib/db/account-link.ts`) re-checks everything inside its transaction and
 * audits `account.link` / `account.unlink` (ids only).
 */

const PERMISSION = { student: "student.manage", teacher: "teacher.manage" } as const;

/** This branch's record → its person's `User` id, or null. */
async function personFor(db: ScopedDb, relation: LinkRelation, recordId: string): Promise<string | null> {
  if (relation === "teacher") return (await db.teachers.findById(recordId))?.userId ?? null;
  return (await db.students.findById(recordId))?.userId ?? null;
}

function pagePath(locale: string, relation: LinkRelation, recordId: string): string {
  return `/${locale}${relation === "teacher" ? ROUTES.centerTeacher(recordId) : ROUTES.centerStudent(recordId)}`;
}

async function staffScope(relation: LinkRelation) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return { error: "pickBranch" } as const;
  if (!ctxCan(ctx, PERMISSION[relation])) return { error: "forbidden" } as const;
  return { ctx };
}

export async function unlinkAccountAction(
  _state: AccountLinkActionState,
  formData: FormData,
): Promise<AccountLinkActionState> {
  const parsed = unlinkAccountSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, relation, recordId } = parsed.data;
  const scope = await staffScope(relation);
  if ("error" in scope) return { error: scope.error };
  const { ctx } = scope;

  const userId = await personFor(scoped(ctx), relation, recordId);
  if (!userId) return { error: "notFound" };
  const result = await unlinkAccount(prisma, { centerId: ctx.center.id, actorUserId: ctx.user.id, userId, relation });
  if (!result.ok) return { error: result.error };

  revalidatePath(pagePath(locale, relation, recordId));
  return { status: "unlinked" };
}

export async function linkAccountAction(
  _state: AccountLinkActionState,
  formData: FormData,
): Promise<AccountLinkActionState> {
  const parsed = linkAccountSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const issue = parsed.error.issues.find((entry) => entry.path[0] === "account");
    return issue ? { fieldErrors: { account: issue.message } } : { error: "notFound" };
  }
  const { locale, relation, recordId, intent } = parsed.data;
  const scope = await staffScope(relation);
  if ("error" in scope) return { error: scope.error };
  const { ctx } = scope;

  const lookup = parseAccountLookup(parsed.data.account);
  if (!lookup) return { fieldErrors: { account: "invalidAccount" } };

  const userId = await personFor(scoped(ctx), relation, recordId);
  if (!userId) return { error: "notFound" };

  // ADD6: refused before anything is looked up, so the answer says nothing about an account.
  if (await isPrivateStudentHere(prisma, ctx.center.id, userId)) return { error: "privateStudent" };

  // A lookup by contact is the identity lookup (SEC-11, D-08): the same
  // per-person and per-branch budget as the add-person match. UI1: on the link
  // itself too — its refusals say as much about an account as the lookup does.
  const allowed = await checkRateLimits([
    { name: "identityLookupPerUser", key: ctx.user.id },
    { name: "identityLookupPerCenter", key: ctx.center.id },
  ]);
  if (!allowed) return { error: "rateLimited" };

  if (intent === "find") {
    const preview = await previewAccountForLink(prisma, lookup);
    if (preview !== "available") return { fieldErrors: { account: preview } };
    return { status: "found", found: lookup };
  }

  const result = await linkAccountByHand(prisma, {
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    userId,
    relation,
    lookup,
  });
  if (!result.ok) {
    return result.error === "accountNotFound" || result.error === "accountInUse" || result.error === "sameAccount"
      ? { fieldErrors: { account: result.error } }
      : { error: result.error };
  }
  revalidatePath(pagePath(locale, relation, recordId));
  return { status: "linked" };
}
