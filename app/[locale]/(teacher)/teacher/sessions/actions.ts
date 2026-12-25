"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import { requestToTeachAction } from "@/app/[locale]/(teacher)/teacher/centers/actions";
import { ownRequestOverlapStop } from "@/lib/own-schedule-gate";
import { branchName } from "@/lib/branch-name";
import { requestPlaceRefusal, withShownCut } from "@/lib/db/request-checks";
import { requestCatalogRefusal } from "@/lib/db/request-terms";
import { requestsAllowed, sessionRequestPayload } from "@/lib/teacher-requests";

import { ctxCan } from "@/lib/auth/tenant";
import { branchesInView, teacherActionScope, teacherBranchContext } from "@/lib/auth/teacher-scope";
import { branchPauseRefusal } from "@/lib/db/branch-pauses";
import { newRequestPastRefusal } from "@/lib/db/teacher-requests";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { sessionTimeZone } from "@/lib/db/session-lifecycle";
import { rankStudents } from "@/lib/db/people-search";
import { taughtByTeacherWhere, teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dayMarker, startOfSessionDay } from "@/lib/scheduling";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  placeRefusalState,
  sessionRequestSchema,
  teacherSessionDescriptionSchema,
  type TeacherActionState,
} from "@/lib/validation/teacher";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { paramsSearchArgs, parseActionArgs } from "@/lib/validation/action-args";
import { localDisplayName } from "@/lib/person-name";

/**
 * Session-description edit only (spec §4.2 item 2). Attendance and payments
 * stay a center-staff action (`app/[locale]/(center)/sessions/actions.ts`) —
 * the teacher portal is read-mostly for sessions.
 */

const NOT_FOUND: TeacherActionState = { error: "notFound" };
const EDIT_DEADLINE_PASSED: TeacherActionState = { error: "editDeadlinePassed" };

// ── Live type-ahead (M18, docs/04 §11.8) ────────────────────────────────────
// Narrowed to students this teacher has actually taught — never a branch's
// full roster — exactly like the /teacher/students search. U7: across the
// branches in view (the page's `?branch=` included), one scoped search per
// branch, merged. Selecting a result keeps the query in a "self-navigate"
// href back to this page: `filters.q` becomes the exact student code (and,
// under All branches, `branch` that student's branch), which re-runs
// `teacherSessionListWhere`'s existing narrowing unchanged.
export async function searchOwnSessionStudentsTypeAheadAction(
  currentParams: string,
  query: string,
): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const scope = await teacherActionScope();
  if (!scope) return [];
  const args = parseActionArgs(paramsSearchArgs, [currentParams, query]);
  if (!args) return [];
  const [params, trimmed] = args;
  if (trimmed.length < 2) return [];

  const kept = new URLSearchParams(params);
  const several = scope.inView.length > 1;
  const perBranch = await Promise.all(
    branchesInView(scope, kept.get("branch")).map(async (ctx) => {
      // SEC-52: a relational filter, not this teacher's whole roster loaded per keystroke.
      const rows = await scoped(ctx).students.search({
        query: trimmed,
        options: { email: false },
        where: taughtByTeacherWhere(ctx.center.id, ctx.user.id, teacherPortalHistoryFloor(ctx)),
        take: 8,
      });
      return rows.map((row) => ({ ...row, branch: ctx.center }));
    }),
  );

  return rankStudents(trimmed, perBranch.flat(), locale)
    .slice(0, 8)
    .map(({ branch, ...row }) => {
      const params = new URLSearchParams(kept);
      params.set("q", row.studentCode);
      if (several) params.set("branch", branch.id);
      return {
        id: row.id,
        primary: localDisplayName(row, row.user, locale),
        secondary: several ? `${row.studentCode} · ${branchName(branch, locale)}` : row.studentCode,
        href: `${ROUTES.teacherSessions}?${params.toString()}`,
      };
    });
}

/**
 * U7: the form names the session's branch; it is re-resolved here
 * (`teacherBranchContext`) and the session re-found there, pinned to this
 * teacher — a session at another branch, or another teacher's, is not found.
 */
export async function updateSessionDescriptionAction(
  _state: TeacherActionState,
  formData: FormData,
): Promise<TeacherActionState> {
  const parsed = teacherSessionDescriptionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, centerId, sessionId, description } = parsed.data;

  const ctx = await teacherBranchContext(centerId);
  if (!ctx) return { error: "forbidden" };
  const db = scoped(ctx);

  const session = await db.sessions.findById(sessionId);
  if (!session || session.teacherId !== ctx.user.id) return NOT_FOUND;

  // The manager-set edit deadline (M10, closing the gap flagged at M5/M7):
  // null means no deadline, the original M7 behavior.
  const deadlineHours = ctx.settings?.teacherEditDeadlineHours ?? null;
  if (deadlineHours !== null) {
    // R7b: the deadline counts hours from the start of the session's day *at
    // the centre* (local midnight), not from UTC midnight — in the session's
    // own frozen timezone (SEC-2b, D-14).
    const dayStart = startOfSessionDay(session.date, sessionTimeZone(session, centreTimeZone(ctx.settings)));
    const deadline = new Date(dayStart.getTime() + deadlineHours * 60 * 60 * 1000);
    if (new Date() > deadline) return EDIT_DEADLINE_PASSED;
  }

  // Pinned to this teacher's own userId as well as the branch — a session
  // belonging to another teacher (even at the same center) matches zero rows
  // here, never gets edited.
  const result = await db.sessions.updateDescription(sessionId, ctx.user.id, description);
  if (result.count === 0) return NOT_FOUND;

  revalidatePath(`/${locale}${ROUTES.teacherSession(sessionId)}`);
  return { status: "saved" };
}

const FORBIDDEN: TeacherActionState = { error: "forbidden" };
const NOT_TRUSTED: TeacherActionState = { error: "notTrusted" };
const REQUEST_NOT_FOUND: TeacherActionState = { error: "notFound" };

/**
 * "Request new session" (spec §4.2 item 2): writes a `ChangeRequest` (type
 * `NEW_SESSION`, M10) at one branch — an extra session on one of the teacher's
 * own classes there, or (Y9) a one-time session with its own title, catalog
 * pick and proposed price — with an optional preferred room. Gated by
 * `requestsAllowed` (trusted, or the branch open to any teacher — AA2) exactly
 * like `createClassRequestAction`.
 * U7: the form's Branch is re-resolved here; its grant and trust are that
 * branch's own. Y9 (D-Y09): a branch where the teacher is not a member is the
 * teach-here path (`requestToTeachAction`, one-time sessions only).
 */
export async function createSessionRequestAction(
  state: TeacherActionState,
  formData: FormData,
): Promise<TeacherActionState> {
  const parsed = sessionRequestSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, centerId, mode, details } = parsed.data;
  // AA10 (T32, D-AA10-4): the teacher's own sessions anywhere at this time — a warning, never a refusal.
  const own = await ownRequestOverlapStop(formData, { kind: "session", date: details.date, startTime: details.startTime, endTime: details.endTime });
  if (own) return own;

  const ctx = await teacherBranchContext(centerId);
  if (!ctx) return requestToTeachAction(state, formData);
  if (!ctxCan(ctx, "changeRequest.create")) return FORBIDDEN;
  if (!requestsAllowed(ctx.membership?.isTrustedTeacher, ctx.settings)) return NOT_TRUSTED;
  const db = scoped(ctx);

  if (mode === "class") {
    // Only a class this teacher actually teaches at this center — never a
    // client-trusted classGroupId (docs/02 §7).
    const classGroup = details.classGroupId ? await db.classGroups.findById(details.classGroupId) : null;
    if (!classGroup || classGroup.teacherId !== ctx.user.id) return REQUEST_NOT_FOUND;
  } else {
    // A one-time session names only what this branch offers (R8, AA4).
    const refused = await requestCatalogRefusal(prisma, ctx.center.id, details);
    if (refused) return { fieldErrors: refused };
  }
  // AA5 (T53): never a day and time that have already passed at the branch.
  const past = await newRequestPastRefusal(prisma, ctx.center.id, details);
  if (past) return { fieldErrors: { date: past } };
  // AA14 (U2, U3): inside the branch's opening hours, and a room of its own.
  const place = await requestPlaceRefusal(prisma, ctx.center.id, details);
  if (place) return placeRefusalState(place);
  // U5: never a request for a date inside a branch pause (approval re-checks).
  if (await branchPauseRefusal(prisma, ctx.center.id, { date: dayMarker(details.date) })) {
    return { error: "branchPaused" };
  }

  await db.changeRequests.create({
    type: "NEW_SESSION",
    requestedBy: ctx.user.id,
    payload: sessionRequestPayload(await withShownCut(prisma, ctx.center.id, { ...details, contactPhone: null })) as never,
  });

  revalidatePath(`/${locale}${ROUTES.teacherSessions}`);
  return { status: "created" };
}
