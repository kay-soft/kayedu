"use server";

import { Prisma } from "@prisma/client";
import { z } from "zod";
import { revalidatePath } from "next/cache";

import { PICK_BRANCH, isPickBranch, requireBranchScope, type PickBranch } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { MATRIX_ROLES, PERMISSIONS, editableActionsFor } from "@/lib/auth/permissions";
import { writeAuditLog } from "@/lib/db/audit";
import { prisma } from "@/lib/db/client";
import { scoped, scopedIgnoringVisibilityWindow, type ScopedDb } from "@/lib/db/scoped";
import {
  listPermissionGrants,
  savePermissionGrants,
  type PermissionGrantWrite,
} from "@/lib/db/permissions";
import { roomCombinationUsage, saveRoomWithLinks } from "@/lib/db/room-sets";
import { formatDay, formatTimeRange } from "@/lib/format";
import { DEFAULT_TIMEZONE, dateKey } from "@/lib/scheduling";
import { createTerm, deleteTerm, setTermActive, updateTerm } from "@/lib/db/terms";
import {
  createPaymentMethod,
  deletePaymentMethod,
  movePaymentMethod,
  renamePaymentMethod,
  setPaymentMethodActive,
} from "@/lib/db/payment-methods";
import {
  countSubjectsLimitedTo,
  findSelectionById,
  removeCatalogSelection,
  selectCatalogEntries,
  setCatalogSelectionActive,
  setSubjectScope,
  updateCatalogSelection,
} from "@/lib/db/catalog";
import { resendCatalogRequest, sendCatalogRequest } from "@/lib/db/catalog-requests";
import { limitValue } from "@/lib/limits";
import { fieldErrorsFrom, type ActionState, type CatalogPickState } from "@/lib/validation/form";
import {
  cardLayoutSchema,
  catalogDeselectSchema,
  catalogRequestSchema,
  catalogSelectSchema,
  catalogSelectionToggleSchema,
  catalogSelectionUpdateSchema,
  subjectScopeSchema,
  generalSettingsSchema,
  paymentMethodMoveSchema,
  paymentMethodSchema,
  paymentMethodUpdateSchema,
  permissionMatrixSchema,
  recordDeleteSchema,
  recordToggleSchema,
  roomSchema,
  roomUpdateSchema,
  termSchema,
  termUpdateSchema,
} from "@/lib/validation/settings";
import { nameClashes } from "@/lib/like";
import { logBestEffort } from "@/lib/log";
import { mediaUploadsEnabled } from "@/lib/media";
import { setCenterLogoPath } from "@/lib/db/platform";
import { readRasterImage, removeStoredObject, uploadCenterLogo } from "@/lib/db/storage";
import { LOGOS_BUCKET, MAX_LOGO_BYTES } from "@/lib/storage-paths";
import { localeSchema } from "@/lib/validation/auth";
import { removeTeacherRequestBlock } from "@/lib/db/teacher-requests";

/**
 * Center configuration (M2). Every action follows docs/02 §7:
 * getTenantContext() → permission check → zod → scoped write → audit if
 * sensitive → revalidate.
 *
 * Nothing here reads a centerId from the client. Foreign keys arriving from a
 * form (a grade's education system, a room's branch) are re-resolved through
 * the scoped helpers, so an id belonging to another center simply does not
 * exist as far as this center is concerned.
 */

const FORBIDDEN: ActionState = { error: "forbidden" };
const NOT_FOUND: ActionState = { error: "notFound" };

type Scope = { ctx: TenantContext; db: ScopedDb };

/** Resolves the context and enforces `center.settings.edit`. */
async function editorScope(): Promise<Scope | PickBranch | null> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "center.settings.edit")) return null;
  return { ctx, db: scoped(ctx) };
}

/** The whole settings subtree shares one revalidation. */
function revalidateSettings(locale: string): void {
  revalidatePath(`/${locale}/settings`, "layout");
}

// ── Rooms — the one master-data entity still centre-authored; education
// systems/grades/subjects moved to the global catalog at M13, see the
// "Academic catalog" section below. ─────────────────────────────────────────

/** "Now" at the centre — what "a future session" is measured against (R3). */
function centreClock(ctx: TenantContext) {
  return { now: new Date(), timeZone: ctx.settings?.timezone ?? DEFAULT_TIMEZONE };
}

/**
 * R3: a room an active class or a non-closed future session uses as part of
 * a **combined** room set cannot be deactivated or deleted — the refusal
 * names how many, so staff know what to move first.
 */
async function roomInCombinationRefusal(
  ctx: TenantContext,
  roomId: string,
): Promise<ActionState | null> {
  const usage = await roomCombinationUsage(prisma, ctx.center.id, roomId, centreClock(ctx));
  if (usage.classes + usage.sessions === 0) return null;
  return { error: "roomInCombination", errorValues: usage };
}

async function toggleRoomRecord(formData: FormData): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = recordToggleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const row = await scope.db.rooms.findById(parsed.data.id);
  if (!row) return NOT_FOUND;

  if (!parsed.data.active) {
    const refusal = await roomInCombinationRefusal(scope.ctx, row.id);
    if (refusal) return refusal;
  }

  await scope.db.rooms.update(row.id, { active: parsed.data.active });
  // Y20 (D-Y20): a room's own changes are audited (ids and the flag only).
  if (row.active !== parsed.data.active) {
    await writeAuditLog({
      centerId: scope.ctx.center.id,
      actorUserId: scope.ctx.user.id,
      action: parsed.data.active ? "room.activate" : "room.deactivate",
      entityType: "Room",
      entityId: row.id,
    });
  }
  revalidateSettings(parsed.data.locale);
  return { status: "saved" };
}

async function deleteRoomRecord(formData: FormData): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = recordDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const row = await scope.db.rooms.findById(parsed.data.id);
  if (!row) return NOT_FOUND;

  const refusal = await roomInCombinationRefusal(scope.ctx, row.id);
  if (refusal) return refusal;

  // Rows that point at this one. Prisma's default action for this optional
  // relation is SET NULL, which would silently orphan a class's room — so we
  // refuse the delete ourselves and let the center deactivate instead. R3:
  // a class or session that uses it as an *extra* room counts too (their
  // cascade would silently shrink a recorded room set). Its links alone do
  // not block: they cascade with the room.
  // Every session counts, however old (SEC-62's "integrity" opt-out).
  const history = scopedIgnoringVisibilityWindow(scope.ctx, "integrity");
  const [classes, sessions, classExtras, sessionExtras] = await Promise.all([
    scope.db.classGroups.count({ roomId: row.id }),
    history.sessions.count({ roomId: row.id }),
    scope.db.classGroupRooms.countForRoom(row.id),
    scope.db.sessionRooms.countForRoom(row.id),
  ]);
  if (classes + sessions + classExtras + sessionExtras > 0) {
    return { error: "inUse" };
  }

  try {
    await scope.db.rooms.remove(row.id);
  } catch (error) {
    // A reference we did not think to count still must not corrupt anything.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    ) {
      return { error: "inUse" };
    }
    throw error;
  }
  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "room.delete",
    entityType: "Room",
    entityId: row.id,
  });

  revalidateSettings(parsed.data.locale);
  return { status: "deleted" };
}

// ── The academic catalog (M13, R8) ──────────────────────────────────────────
// A centre picks from the platform-owned global catalog and edits only its own
// display names (Arabic and English) for that pick, an education system's
// default price and cut, and where it teaches a subject (AA4). Nothing here ever
// writes to a canonical CatalogEducationSystem/CatalogGrade/CatalogSubject
// row. A centre that needs an entry the catalog lacks asks for it (BUG4,
// D-BUG4-3), and a platform admin adds it by hand (/admin/catalog).

/** BUG4 (note 17): several entries at once; one that cannot be added never loses the others. */
export async function selectCatalogEntriesAction(
  _state: CatalogPickState,
  formData: FormData,
): Promise<CatalogPickState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = catalogSelectSchema.safeParse({ ...Object.fromEntries(formData), catalogIds: formData.getAll("catalogId") });
  if (!parsed.success) return { error: fieldErrorsFrom(parsed.error).catalogIds ?? "notFound" };

  const { kind, catalogIds, locale } = parsed.data;
  const picked = await selectCatalogEntries(prisma, scope.ctx.center.id, kind, catalogIds);
  revalidateSettings(locale);
  return picked.added > 0 ? { status: "created", picked } : { error: picked.already > 0 ? "catalogAlreadySelected" : "notFound" };
}

/** BUG4 (note 18, D-BUG4-3): asks KayEdu for a missing entry, or sends one again after changes were asked. */
export async function sendCatalogRequestAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = catalogRequestSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { requestId, locale, ...draft } = parsed.data;
  const who = { centerId: scope.ctx.center.id, actorUserId: scope.ctx.user.id };
  const result = requestId
    ? await resendCatalogRequest(prisma, { ...who, requestId, draft })
    : await sendCatalogRequest(prisma, { ...who, draft, limit: await limitValue("openCatalogRequests") });
  if (!result.ok) {
    if ("field" in result) return { fieldErrors: { [result.field]: result.error } };
    return result.error === "tooManyOpen" ? { error: result.error, errorValues: { limit: result.limit } } : { error: result.error };
  }

  revalidateSettings(locale);
  return { status: requestId ? "saved" : "created" };
}

export async function updateCatalogSelectionAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = catalogSelectionUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { selectionId, displayNameAr, displayNameEn, defaults, locale } = parsed.data;
  const existing = await findSelectionById(prisma, scope.ctx.center.id, selectionId);
  if (!existing) return NOT_FOUND;

  // AA4 (D-AA4-6): a subject's row also says where it is taught. Its own write
  // and audit row come first — refused, nothing on the row changes.
  if (existing.kind === "SUBJECT") {
    const where = subjectScopeSchema.safeParse({
      mode: formData.get("scopeMode") ?? "all",
      gradeIds: formData.getAll("scopeGradeId"),
      educationSystemIds: formData.getAll("scopeSystemId"),
    });
    if (!where.success) return { fieldErrors: fieldErrorsFrom(where.error) };
    const limited = await setSubjectScope(prisma, {
      centerId: scope.ctx.center.id,
      actorUserId: scope.ctx.user.id,
      selectionId,
      ...where.data,
    });
    if (!limited.ok) return { error: limited.error, errorValues: { classes: limited.classes ?? 0 } };
  }

  const updated = await updateCatalogSelection(prisma, selectionId, {
    displayNameAr,
    displayNameEn,
    ...(existing.kind === "EDUCATION_SYSTEM" ? { defaults } : {}),
  });

  // A rename (or a default price or cut change) is a centre-visible change to
  // what staff, teachers and students read — audited with before/after
  // (CLAUDE.md rule 7). D-20: the typed display names stay on the selection;
  // the audit row says which one changed, and carries the amounts themselves.
  const renamedAr = existing.displayNameAr !== updated.displayNameAr;
  const renamedEn = existing.displayNameEn !== updated.displayNameEn;
  const money = (row: typeof existing) => ({
    basePrice: row.basePrice,
    defaultShareType: row.defaultShareType,
    defaultShareValue: row.defaultShareValue,
  });
  const defaultsChanged = JSON.stringify(money(existing)) !== JSON.stringify(money(updated));
  if (renamedAr || renamedEn || defaultsChanged) {
    await writeAuditLog({
      centerId: scope.ctx.center.id,
      actorUserId: scope.ctx.user.id,
      action: "catalog.selection.update",
      entityType: "CenterCatalogSelection",
      entityId: selectionId,
      before: { kind: existing.kind, ...money(existing) },
      after: { kind: existing.kind, ...money(updated), renamedAr, renamedEn },
    });
  }
  revalidateSettings(locale);
  return { status: "saved" };
}

export async function toggleCatalogSelectionAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = catalogSelectionToggleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { selectionId, active, locale } = parsed.data;
  const existing = await findSelectionById(prisma, scope.ctx.center.id, selectionId);
  if (!existing) return NOT_FOUND;

  await setCatalogSelectionActive(prisma, selectionId, active);
  revalidateSettings(locale);
  return { status: "saved" };
}

export async function deselectCatalogEntryAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = catalogDeselectSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { selectionId, locale } = parsed.data;
  const existing = await findSelectionById(prisma, scope.ctx.center.id, selectionId);
  if (!existing) return NOT_FOUND;

  // Rows that point at this one — refuse the deselect rather than silently
  // orphaning a class/session/student that still relies on it.
  let inUse = 0;
  // AA4: a grade or a system a subject is limited to stays picked — without it
  // the limit would name something this branch no longer teaches.
  let limitedSubjects = 0;
  if (existing.kind === "EDUCATION_SYSTEM" && existing.educationSystemId) {
    const { educationSystemId } = existing;
    const [classes, students, limits] = await Promise.all([
      scope.db.classGroups.count({ educationSystemId }),
      scope.db.students.count({ educationSystemId }),
      countSubjectsLimitedTo(prisma, scope.ctx.center.id, { educationSystemId }),
    ]);
    inUse = classes + students;
    limitedSubjects = limits;
  } else if (existing.kind === "GRADE" && existing.gradeId) {
    // A subject is not "under" a grade, so the centre's subject picks never
    // block a grade's deselect — only what uses or names the grade itself.
    const { gradeId } = existing;
    const [classes, students, limits] = await Promise.all([
      scope.db.classGroups.count({ gradeId }),
      scope.db.students.count({ gradeId }),
      countSubjectsLimitedTo(prisma, scope.ctx.center.id, { gradeId }),
    ]);
    inUse = classes + students;
    limitedSubjects = limits;
  } else if (existing.kind === "SUBJECT" && existing.subjectId) {
    inUse = await scope.db.classGroups.count({ subjectId: existing.subjectId });
  }
  if (inUse > 0) return { error: "inUse" };
  if (limitedSubjects > 0) return { error: "limitsSubjects", errorValues: { subjects: limitedSubjects } };

  await removeCatalogSelection(prisma, selectionId);
  revalidateSettings(locale);
  return { status: "deleted" };
}

// ── Rooms ──────────────────────────────────────────────────────────────────

export async function createRoomAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = roomSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { name, capacity, linkedRoomIds, locale } = parsed.data;
  // SEC-61: compared by the one name key, never with an (I)LIKE.
  if (nameClashes(name, await scope.db.rooms.list())) return { fieldErrors: { name: "duplicateName" } };

  const failure = await saveRoom(scope, null, { name, capacity }, linkedRoomIds, locale);
  if (failure) return failure;
  revalidateSettings(locale);
  return { status: "created" };
}

export async function updateRoomAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = roomUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { id, name, capacity, linkedRoomIds, locale } = parsed.data;
  if (!(await scope.db.rooms.findById(id))) return NOT_FOUND;

  if (nameClashes(name, await scope.db.rooms.list({ NOT: { id } }))) {
    return { fieldErrors: { name: "duplicateName" } };
  }

  // Capacity has no further rule today: it is a plain edit, and seats on a
  // class are derived from it at read time (lib/rooms.ts), never stored.
  const failure = await saveRoom(scope, id, { name, capacity }, linkedRoomIds, locale);
  if (failure) return failure;
  revalidateSettings(locale);
  return { status: "saved" };
}

/** The "still in use" refusal: counts, plus the first few classes and sessions by name. */
function inUseRefusal(
  result: Extract<Awaited<ReturnType<typeof saveRoomWithLinks>>, { error: "combinationInUse" }>,
  locale: string,
): ActionState {
  const list = new Intl.ListFormat(locale, { style: "long", type: "conjunction" });
  const sessionNames = result.sessionList.map(
    (row) => `${row.name} — ${formatDay(row.date, locale)}, ${formatTimeRange(row.startTime, row.endTime, locale)}`,
  );
  return {
    error: "combinationInUse",
    errorValues: {
      classes: result.classes,
      sessions: result.sessions,
      classList: result.classNames.length > 0 ? list.format(result.classNames) : "none",
      classMore: Math.max(0, result.classes - result.classNames.length),
      sessionList: sessionNames.length > 0 ? list.format(sessionNames) : "none",
      sessionMore: Math.max(0, result.sessions - sessionNames.length),
    },
  };
}

/**
 * The one write behind Add room and Edit room: the room's fields and its
 * "Can be combined with" set in a single transaction (a refusal changes
 * nothing), with one `AuditLog` row per link added or removed written on that
 * same transaction (rule 7 — `saveRoomWithLinks`). Returns the refusal, or null
 * when saved. `roomId` null = create.
 */
async function saveRoom(
  scope: Scope,
  roomId: string | null,
  fields: { name: string; capacity: number },
  linkedRoomIds: string[],
  locale: string,
): Promise<ActionState | null> {
  const result = await saveRoomWithLinks(
    prisma,
    scope.ctx.center.id,
    roomId,
    fields,
    linkedRoomIds,
    centreClock(scope.ctx),
    locale,
    scope.ctx.user.id,
  );
  if (!result.ok) {
    if (result.error === "combinationInUse") return inUseRefusal(result, locale);
    return { error: result.error === "roomNotFound" ? "notFound" : result.error };
  }
  return null;
}

export async function toggleRoomAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return toggleRoomRecord(formData);
}

export async function deleteRoomAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return deleteRoomRecord(formData);
}

// ── Payment methods (R1) ───────────────────────────────────────────────────
// Same gate as rooms (`center.settings.edit` — no new matrix action). Every
// rule that can refuse a change (last active method, referenced → deactivate
// instead of delete) lives in lib/db/payment-methods.ts; these actions only
// resolve the scope, validate, call in, and audit. A recorded payment keeps
// its own frozen `methodLabelSnapshot`, so nothing here can relabel history.

export async function createPaymentMethodAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = paymentMethodSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { name, locale } = parsed.data;
  const result = await createPaymentMethod(prisma, scope.ctx.center.id, name);
  if (!result.ok) return { fieldErrors: { name: result.error } };

  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "paymentMethod.create",
    entityType: "CenterPaymentMethod",
    entityId: result.method.id,
    after: { active: result.method.active },
  });

  revalidateSettings(locale);
  return { status: "created" };
}

export async function updatePaymentMethodAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = paymentMethodUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { id, name, locale } = parsed.data;
  const result = await renamePaymentMethod(prisma, scope.ctx.center.id, id, name);
  if (!result.ok) {
    return result.error === "duplicateName"
      ? { fieldErrors: { name: "duplicateName" } }
      : NOT_FOUND;
  }

  if (result.before.name !== name) {
    await writeAuditLog({
      centerId: scope.ctx.center.id,
      actorUserId: scope.ctx.user.id,
      action: "paymentMethod.rename",
      entityType: "CenterPaymentMethod",
      entityId: id,
      after: { renamed: true },
    });
  }

  revalidateSettings(locale);
  return { status: "saved" };
}

export async function togglePaymentMethodAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = recordToggleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { id, active, locale } = parsed.data;
  const result = await setPaymentMethodActive(prisma, scope.ctx.center.id, id, active);
  if (!result.ok) return { error: result.error };

  if (result.before.active !== active) {
    await writeAuditLog({
      centerId: scope.ctx.center.id,
      actorUserId: scope.ctx.user.id,
      action: active ? "paymentMethod.activate" : "paymentMethod.deactivate",
      entityType: "CenterPaymentMethod",
      entityId: id,
      before: { active: result.before.active },
      after: { active },
    });
  }

  revalidateSettings(locale);
  return { status: "saved" };
}

/** UP1 (D-UP1-4): one step up or down in the branch's own order. */
export async function movePaymentMethodAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = paymentMethodMoveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { id, direction, locale } = parsed.data;
  const result = await movePaymentMethod(prisma, scope.ctx.center.id, id, direction);
  if (!result.ok) return { error: result.error };

  if (result.from !== result.to) {
    await writeAuditLog({
      centerId: scope.ctx.center.id,
      actorUserId: scope.ctx.user.id,
      action: "paymentMethod.move",
      entityType: "CenterPaymentMethod",
      entityId: id,
      before: { place: result.from },
      after: { place: result.to },
    });
  }

  revalidateSettings(locale);
  return { status: "moved" };
}

export async function deletePaymentMethodAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = recordDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { id, locale } = parsed.data;
  const result = await deletePaymentMethod(prisma, scope.ctx.center.id, id);
  if (!result.ok) return { error: result.error };

  // A referenced method is deactivated instead (M18 convention) — audited as
  // what actually happened, with the delete request noted.
  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action:
      result.outcome === "deleted" ? "paymentMethod.delete" : "paymentMethod.deactivate",
    entityType: "CenterPaymentMethod",
    entityId: id,
    before: { active: result.before.active },
    after:
      result.outcome === "deleted"
        ? null
        : { active: false, trigger: "deleteRequestedButReferencedByPayments" },
  });

  revalidateSettings(locale);
  return { status: result.outcome };
}

// ── Terms (R4) ─────────────────────────────────────────────────────────────
// Same gate as rooms and payment methods (`center.settings.edit`). A term is
// a preset whose dates a class COPIES (AA5: the class also keeps the term's id,
// for grouping only), so renaming or redating one moves no class and a delete is
// always a hard delete. "End this term's classes now" is terms/actions.ts. The
// case-insensitive name rule and the period rule live in lib/db/terms.ts.
// Every change is audited.

/** A term's audit shape — its dates and state; never its typed name (D-20). */
function termJson(term: { startDate: Date; endDate: Date; active: boolean }) {
  return {
    startDate: dateKey(term.startDate),
    endDate: dateKey(term.endDate),
    active: term.active,
  };
}

export async function createTermAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = termSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { locale, name, startDate, endDate } = parsed.data;
  const result = await createTerm(prisma, scope.ctx.center.id, { name, startDate, endDate });
  if (!result.ok) {
    return { fieldErrors: { [result.error === "duplicateName" ? "name" : "endDate"]: result.error } };
  }

  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "term.create",
    entityType: "CenterTerm",
    entityId: result.term.id,
    after: termJson(result.term),
  });

  revalidateSettings(locale);
  return { status: "created" };
}

export async function updateTermAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = termUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { locale, id, name, startDate, endDate } = parsed.data;
  const result = await updateTerm(prisma, scope.ctx.center.id, id, { name, startDate, endDate });
  if (!result.ok) {
    if (result.error === "notFound") return NOT_FOUND;
    return { fieldErrors: { [result.error === "duplicateName" ? "name" : "endDate"]: result.error } };
  }

  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "term.update",
    entityType: "CenterTerm",
    entityId: id,
    before: termJson(result.before),
    after: termJson(result.term),
  });

  revalidateSettings(locale);
  return { status: "saved" };
}

export async function toggleTermAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = recordToggleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { id, active, locale } = parsed.data;
  const result = await setTermActive(prisma, scope.ctx.center.id, id, active);
  if (!result.ok) return NOT_FOUND;

  if (result.before.active !== active) {
    await writeAuditLog({
      centerId: scope.ctx.center.id,
      actorUserId: scope.ctx.user.id,
      action: active ? "term.activate" : "term.deactivate",
      entityType: "CenterTerm",
      entityId: id,
      before: termJson(result.before),
      after: { active },
    });
  }

  revalidateSettings(locale);
  return { status: "saved" };
}

export async function deleteTermAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = recordDeleteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { id, locale } = parsed.data;
  const result = await deleteTerm(prisma, scope.ctx.center.id, id);
  if (!result.ok) return NOT_FOUND;

  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "term.delete",
    entityType: "CenterTerm",
    entityId: id,
    before: termJson(result.before),
  });

  revalidateSettings(locale);
  return { status: "deleted" };
}

// ── General settings (timeout, late threshold, windows, requests) ──────────

export async function saveGeneralSettingsAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = generalSettingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const {
    locale,
    teacherTimeoutDays,
    defaultLateThreshold,
    timezone,
    teacherEditDeadlineHours,
    centerDataVisibilityDays,
    teacherDataVisibilityDays,
    publicListing,
    openToTeacherRequests,
    teacherConfirmDays,
    address,
    mapUrl,
  } = parsed.data;

  const before = await scope.db.settings.get();
  await scope.db.settings.save({
    teacherTimeoutDays,
    defaultLateThreshold,
    timezone,
    teacherEditDeadlineHours,
    centerDataVisibilityDays,
    teacherDataVisibilityDays,
    publicListing,
    openToTeacherRequests,
    teacherConfirmDays,
    address,
    mapUrl,
  });

  await writeAuditLog({
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    action: "center.settings.update",
    entityType: "CenterSettings",
    entityId: scope.ctx.center.id,
    before: before
      ? {
          teacherTimeoutDays: before.teacherTimeoutDays,
          defaultLateThreshold: before.defaultLateThreshold,
          timezone: before.timezone,
          centerDataVisibilityDays: before.centerDataVisibilityDays,
          teacherDataVisibilityDays: before.teacherDataVisibilityDays,
          teacherEditDeadlineHours: before.teacherEditDeadlineHours,
          publicListing: before.publicListing,
          openToTeacherRequests: before.openToTeacherRequests,
          teacherConfirmDays: before.teacherConfirmDays,
          // Y15: whether each is set — never the text (audit rows carry no free text).
          hasAddress: before.address !== null,
          hasMapUrl: before.mapUrl !== null,
        }
      : null,
    after: {
      teacherTimeoutDays,
      defaultLateThreshold,
      timezone,
      centerDataVisibilityDays,
      teacherDataVisibilityDays,
      // SEC-74: the edit deadline is a setting too — it was missing here.
      teacherEditDeadlineHours,
      // F5: listing on the public Explore pages.
      publicListing,
      // Y9: who may send this branch class and session requests.
      openToTeacherRequests,
      // AA14: how long they have to confirm what the branch changed.
      teacherConfirmDays,
      // Y15: the branch's address and map link — set or not, never the text.
      hasAddress: address !== null,
      hasMapUrl: mapUrl !== null,
    },
  });

  revalidateSettings(locale);
  return { status: "saved" };
}

// ── Teacher request blocks (Y9, D-Y09) ────────────────────────────────────

const removeRequestBlockSchema = z.object({ locale: localeSchema, id: z.string().trim().min(1).max(64) });

/**
 * Settings → General → "Blocked from sending requests": lifts one block, so
 * that teacher may ask this branch again (while it is open to requests). The
 * same right as the rest of the page (`center.settings.edit`); audited
 * `teacherRequestBlock.delete` by the data layer, ids only.
 */
export async function removeTeacherRequestBlockAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = removeRequestBlockSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await removeTeacherRequestBlock(prisma, scope.ctx.center.id, parsed.data.id, scope.ctx.user.id);
  if (!result.ok) return { error: result.error };

  revalidateSettings(parsed.data.locale);
  return { status: "deleted" };
}

// ── ID-card customization ──────────────────────────────────────────────────

export async function saveCardLayoutAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = cardLayoutSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { cardLayout, locale } = parsed.data;
  await scope.db.settings.save({
    // Prisma distinguishes "JSON null" from "clear the column"; an empty
    // editor means no customization at all.
    cardLayout:
      cardLayout === null
        ? Prisma.DbNull
        : (cardLayout as Prisma.InputJsonValue),
  });

  revalidateSettings(locale);
  return { status: "saved" };
}

// ── The permission matrix (M12) ────────────────────────────────────────────

/**
 * `/settings/permissions` — OWNER only, by UI (the page redirects a non-owner
 * away) **and** here, by direct action call (docs/03-build-order.md M12
 * "Done when"). `permission.manage` is one of the ceiling-forced ownership
 * actions (`lib/auth/permissions.ts`), so this `ctxCan` check can never be
 * satisfied by any stored grant — only by actually being OWNER.
 */
export async function savePermissionMatrixAction(
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "permission.manage")) return FORBIDDEN;

  const parsed = permissionMatrixSchema.safeParse({
    locale: formData.get("locale"),
  });
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale } = parsed.data;

  const before = await listPermissionGrants(prisma, ctx.center.id);

  // The grid submits one `grant__<role>__<action>` checkbox per editable
  // cell. Which cells are editable is decided here, server-side, from the
  // same `editableActionsFor()` the page rendered the grid from — a forged
  // field for a role/action pair outside that set (an owner-only action, or
  // one on that role's forbidden ceiling) is silently dropped, never written,
  // so the ceiling holds even against a hand-crafted POST.
  const writes: PermissionGrantWrite[] = [];
  for (const role of MATRIX_ROLES) {
    const editable = new Set(editableActionsFor(role));
    for (const action of PERMISSIONS) {
      if (!editable.has(action)) continue;
      writes.push({
        role,
        action,
        allowed: formData.get(`grant__${role}__${action}`) === "on",
      });
    }
  }

  await savePermissionGrants(prisma, ctx.center.id, writes);

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "permission.matrix.update",
    entityType: "PermissionGrant",
    entityId: ctx.center.id,
    before,
    after: writes,
  });

  revalidateSettings(locale);
  return { status: "saved" };
}

// ── Branding: the branch's own logo (F8) ───────────────────────────────────

/**
 * Change the branch logo. Same checks as at creation — typed by its bytes,
 * PNG/JPEG/WebP, `MAX_LOGO_BYTES` — then, until the media provider is
 * connected (`MEDIA_UPLOADS_ENABLED`), refused as `mediaNotConnected` with
 * nothing stored. Audited `center.logo.update`.
 */
export async function updateCenterLogoAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) return { error: "logoMissing" };

  const image = await readRasterImage(file, MAX_LOGO_BYTES);
  if (!image.ok) return { error: image.error };
  if (!mediaUploadsEnabled()) return { error: "mediaNotConnected" };

  const centerId = scope.ctx.center.id;
  const uploaded = await uploadCenterLogo(centerId, file);
  if (!uploaded.ok) return { error: uploaded.error };

  const previous = scope.ctx.center.logoPath;
  await setCenterLogoPath(prisma, centerId, uploaded.path);
  if (previous && previous !== uploaded.path) {
    await removeStoredObject(centerId, LOGOS_BUCKET, previous).catch(logBestEffort("replaced logo clean-up"));
  }

  await writeAuditLog({
    centerId,
    actorUserId: scope.ctx.user.id,
    action: "center.logo.update",
    entityType: "Center",
    entityId: centerId,
    before: { hadLogo: Boolean(previous) },
    after: { hasLogo: true },
  });

  revalidateSettings(localeOf(formData));
  return { status: "saved" };
}

/** Remove the branch logo (the mark falls back to the initial). Audited `center.logo.remove`. */
export async function removeCenterLogoAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const scope = await editorScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const centerId = scope.ctx.center.id;
  const previous = scope.ctx.center.logoPath;
  if (!previous) return { status: "deleted" };

  await setCenterLogoPath(prisma, centerId, null);
  await removeStoredObject(centerId, LOGOS_BUCKET, previous).catch(logBestEffort("removed logo clean-up"));

  await writeAuditLog({
    centerId,
    actorUserId: scope.ctx.user.id,
    action: "center.logo.remove",
    entityType: "Center",
    entityId: centerId,
    before: { hadLogo: true },
    after: { hasLogo: false },
  });

  revalidateSettings(localeOf(formData));
  return { status: "deleted" };
}

function localeOf(formData: FormData): string {
  const parsed = localeSchema.safeParse(formData.get("locale"));
  return parsed.success ? parsed.data : "en";
}
