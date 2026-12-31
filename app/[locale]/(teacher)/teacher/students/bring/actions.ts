"use server";

import { revalidatePath } from "next/cache";

import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { ctxCan, type TenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { importLists } from "@/lib/db/people-import";
import { createClassJoinLink, revokeClassJoinLink } from "@/lib/db/private-join-links";
import { bringRight } from "@/lib/db/private-right";
import { bringManyStudents, countOtherStudy, ownStudentLists } from "@/lib/db/private-students";
import { ownPlace, type TeacherActor, type TeacherPlace } from "@/lib/db/teacher-students";
import { formatDate } from "@/lib/format";
import { displayName } from "@/lib/person-name";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { bringFromListsSchema, classJoinLinkCreateSchema, classJoinLinkRevokeSchema, type BringManyState } from "@/lib/validation/private-students";
import type { WorkspaceJoinLinkActionState } from "@/lib/validation/workspace-join-links";

/**
 * ADD6 (D-ADD6-6, -8) — many private students from the teacher's own lists, and a
 * registration link to one of their classes. The teacher is always the session's;
 * the branch is the posted one, resolved again (U7), with `student.manage.own`;
 * the right to bring private students is asked by every writer, inside its own
 * transaction. Nothing here is a branch's.
 */

const actorOf = (ctx: TenantContext): TeacherActor => ({ centerId: ctx.center.id, teacherUserId: ctx.user.id });

/** The ticked students into one class or session. A key that is not on the teacher's own lists finds nobody. */
export async function bringFromListsAction(_state: BringManyState, formData: FormData): Promise<BringManyState> {
  const parsed = bringFromListsSchema.safeParse({ ...Object.fromEntries(formData), keys: formData.getAll("keys") });
  if (!parsed.success) {
    const issue = parsed.error.issues.find((entry) => entry.path[0] === "keys");
    return { error: issue?.message === "chooseOne" || issue?.message === "tooMany" ? issue.message : "notFound" };
  }
  const { locale, keys, decision } = parsed.data;
  const ctx = await teacherBranchContext(parsed.data.centerId);
  if (!ctx || !ctxCan(ctx, "student.manage.own")) return { error: "forbidden" };
  const actor = actorOf(ctx);
  const right = await bringRight(prisma, actor);
  if (right.refusal) return { error: right.refusal };
  const place: TeacherPlace = { kind: parsed.data.placeKind, id: parsed.data.placeId };
  const target = await ownPlace(prisma, actor, place);
  if (!target) return { error: "notFound" };
  if (!target.active) return { error: "classInactive" };

  const offered = await importLists(prisma, actor.centerId);
  const lists = await ownStudentLists(prisma, actor, {
    offered: { grades: new Set(offered.grades.map((row) => row.id)), systems: new Set(offered.systems.map((row) => row.id)) },
    keys,
  });
  const students = lists.flatMap((list) => list.students);
  if (students.length === 0) return { error: "chooseOne" };
  if (!decision) {
    const otherStudy = countOtherStudy(students, target);
    if (otherStudy > 0) return { otherStudy };
  }
  if (!(await checkRateLimits([{ name: "privateStudentsBringPerUser", key: ctx.user.id }]))) return { error: "rateLimited" };

  const outcome = await bringManyStudents(prisma, actor, { place, students, via: "lists", locale });
  revalidatePath(`/${locale}${place.kind === "class" ? ROUTES.teacherClass(place.id) : ROUTES.teacherSession(place.id)}`);
  return {
    done: {
      added: outcome.added,
      failed: outcome.failed.map(({ index, error, date }) => ({
        name: displayName(students[index].contact, locale),
        error,
        ...(date ? { date: formatDate(date, locale) } : {}),
      })),
    },
  };
}

/** Share a registration link: the token comes back once, in this answer only (it is stored hashed). */
export async function createClassJoinLinkAction(_state: WorkspaceJoinLinkActionState, formData: FormData): Promise<WorkspaceJoinLinkActionState> {
  const parsed = classJoinLinkCreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.path[0] === "duration") ? "duration" : "notFound" };
  const { locale, classId, duration } = parsed.data;
  const ctx = await teacherBranchContext(parsed.data.centerId);
  if (!ctx || !ctxCan(ctx, "student.manage.own")) return { error: "forbidden" };
  const result = await createClassJoinLink(prisma, actorOf(ctx), classId, { duration });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/${locale}${ROUTES.teacherStudents}/bring`);
  return { status: "created", token: result.token, expiresAt: result.expiresAt.toISOString() };
}

/** Switching a link off only withdraws: being the teacher whose link it is is enough. */
export async function revokeClassJoinLinkAction(_state: WorkspaceJoinLinkActionState, formData: FormData): Promise<WorkspaceJoinLinkActionState> {
  const parsed = classJoinLinkRevokeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const ctx = await teacherBranchContext(parsed.data.centerId);
  if (!ctx) return { error: "forbidden" };
  const result = await revokeClassJoinLink(prisma, actorOf(ctx), parsed.data.linkId);
  if (!result.ok) return { error: "linkGone" };
  revalidatePath(`/${parsed.data.locale}${ROUTES.teacherStudents}/bring`);
  return { status: "revoked" };
}
