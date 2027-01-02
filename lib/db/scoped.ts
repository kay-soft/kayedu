import type {
  EnrollmentStatus,
  Prisma,
  PrismaClient,
  ChangeRequestStatus,
  ChangeRequestType,
  ReservationStatus,
  Role,
  SessionBookingStatus,
  SessionStatus,
} from "@prisma/client";
// Relative imports and an injected client (SYS): `npm run check:visibility`
// calls the real helpers by direct call, outside Next (docs/02 §5). The app
// passes the shared singleton through `scoped(ctx)`.
import { prisma as sharedClient } from "./client.ts";
import * as catalog from "./catalog.ts";
import { CATALOG_OVERRIDE_SELECT, catalogLabel } from "../catalog.ts";
import { OPTIONAL_SESSION } from "../session-kinds.ts";
import { sessionLabelSelect } from "../session-label.ts";
import {
  TEACHER_LIST_SELECT,
  studentListSelect,
} from "./students.ts";
import {
  classDetailInclude,
  classListSelect,
} from "./classes.ts";
import {
  sessionDetailInclude,
  SESSION_MOVE_LINKS_SELECT,
  sessionListSelect,
} from "./sessions.ts";
import {
  requireScopedById,
  scopedData,
  scopedFindById,
  scopedWhere,
} from "./tenant-scope.ts";
import { BRANCH_TRAIL_WHERE } from "../audit-categories.ts";
import { inIdOrder, studentMatches, teacherMatches } from "./people-search.ts";
import type { StudentSearchOptions } from "../search.ts";
import { withoutAssistantId } from "./request-view.ts";
import { staffInvitationFilter, staffMembershipFilter } from "./staff-filter.ts";
import { BRANCH_INVITATION } from "./staff-invitations.ts";
import { centreReadFloor, type VisibilitySettings } from "./visibility.ts";
import { consecutiveAbsenceCount } from "./attendance.ts";
import {
  PAYMENT_METHOD_ORDER,
  listActivePaymentMethods,
} from "./payment-methods.ts";
import { listSessionAttendanceChanges } from "./session-lifecycle.ts";
import { loadRoomLinks } from "./room-sets.ts";
import { NOT_MOVED_SESSION, OPEN_CLASS_SESSION } from "./slot-conflicts.ts";
import { boardSessionSelect } from "./settlement-board.ts";
import { listCenterTerms } from "./terms.ts";
import { BOOKABLE_NOW_SELECT, BOOKABLE_SESSION, isBookableNow } from "./session-seats.ts";
import { centreTimeZone, todayInTimezone } from "../scheduling.ts";

/**
 * What a scoped data layer needs of the request's tenant context — a real
 * `TenantContext` (`lib/auth/tenant.ts`) satisfies it; a gate builds one by
 * hand.
 */
export type ScopeContext = {
  center: { id: string };
  /**
   * The language of the page being built (`TenantContext.locale`, next-intl's
   * `getLocale`) — never the account's remembered `User.locale`, which only
   * decides where sign-in lands (AA13, D-AA13-3).
   */
  locale: string;
  role: string;
  isPlatformAdmin: boolean;
  settings: VisibilitySettings | null;
};

/** Typed so a spread into a Prisma `where` keeps the enum, not `string`. */
const TEACHER: Role = "TEACHER";
const ACTIVE_ENROLLMENT: EnrollmentStatus = "ACTIVE";
const EXISTING_ENROLLMENT_STATUSES: EnrollmentStatus[] = ["ACTIVE", "BLOCKED"];
const CANCELLED_STATUS: SessionStatus = "CANCELLED";
const PENDING_CHANGE_REQUEST: ChangeRequestStatus = "PENDING";
const PENDING_RESERVATION: ReservationStatus = "PENDING";
const PENDING_BOOKING: SessionBookingStatus = "PENDING";
const CONFIRMED_BOOKING: SessionBookingStatus = "CONFIRMED";

/**
 * The PENDING bookings `/approvals` and a teacher's own queue list (F7: and
 * count). One `where`, shared by `sessionBookings.listPending` and
 * `countPending`, so a tab's number and its rows cannot disagree.
 */
function pendingBookingWhere(
  centerId: string,
  timeZone: string,
  teacherId: string | undefined,
  now: Date,
): Prisma.SessionBookingWhereInput {
  return scopedWhere(centerId, {
    status: PENDING_BOOKING,
    session: {
      ...BOOKABLE_SESSION,
      // The branch's own today; "not started" is then exact, per session.
      date: { gte: todayInTimezone(timeZone, now) },
      // Y16 (D-Y16): a class session's queue is its class teacher's; a
      // revision's is its own teacher's, and a one-time revision has no class.
      OR: [
        { kind: "REGULAR", classGroup: { active: true, ...(teacherId ? { teacherId } : {}) } },
        {
          ...OPTIONAL_SESSION,
          ...(teacherId ? { teacherId } : {}),
          OR: [{ classGroupId: null }, { classGroup: { active: true } }],
        },
      ],
    },
  });
}

/**
 * Tenant-scoped data access (docs/02-architecture.md §5).
 *
 * Components and Server Actions never touch `prisma.*` for a tenant table
 * directly — they go through `scoped(ctx)`, which injects `ctx.center.id` into
 * every `where` and every `data`. A missing centerId filter is a bug.
 *
 * Only the models the built milestones need are exposed. Later milestones add
 * models here rather than reaching around this module.
 *
 * Every helper below funnels through scopedWhere/scopedData, so a second (or
 * hundredth) center needs no code change — only its own rows.
 */
export function scoped(ctx: ScopeContext) {
  return scopedWith(sharedClient, ctx);
}

/**
 * `scoped(ctx)` over an explicit client — the dependency-injection seam
 * (docs/02 §5): the app uses `scoped(ctx)`; a gate passes its own client.
 */
export function scopedWith(client: PrismaClient, ctx: ScopeContext, options: { now?: Date } = {}) {
  // `now` is the gates' injectable clock; the app passes nothing.
  return buildScoped(client, ctx, centreReadFloor(ctx, options.now));
}

/**
 * Why a caller reads past the data-visibility window. The window is a read
 * restriction for centre-side roles (CLAUDE.md rule 9), and only these may
 * opt out of it — say which at the call site:
 * - `"integrity"` — a writer's own guard that must see the whole history
 *   (a delete blocker, an "in use" count): refusing a delete because of a
 *   record the person cannot see is right; allowing it because the record is
 *   old would corrupt history.
 * - `"settlement"` / `"audit"` — the two carve-outs (docs/01 §7): payout
 *   records and the audit trail stay readable whatever their age.
 */
export type VisibilityWindowOptOut = "integrity" | "settlement" | "audit";

/**
 * `scoped(ctx)` without the data-visibility window (SEC-62) — the one named
 * opt-out. Every other read goes through `scoped(ctx)`, which injects the
 * window floor beside `centerId`.
 */
export function scopedIgnoringVisibilityWindow(
  ctx: ScopeContext,
  // Documents the call site; the behaviour is the same for every reason.
  _reason: VisibilityWindowOptOut,
  client: PrismaClient = sharedClient,
) {
  return buildScoped(client, ctx, null);
}

function buildScoped(prisma: PrismaClient, ctx: ScopeContext, visibilityFloor: Date | null) {
  const centerId = ctx.center.id;
  // SEC-62 — the M19 data-visibility window (docs/01 §7), injected here
  // beside `centerId` into every session, attendee, attendance-change,
  // payment and expense read (and `refunds.list`): a direct URL or API call
  // cannot reach past it. `null` for a platform admin, for a TEACHER/
  // STUDENT/PARENT context (never windowed) and for the opt-out above.
  // Sessions/Analytics/Expenses still clamp their own date filter too, so a
  // range that starts before the floor reads as starting at it.
  const sessionInWindow = (where?: Prisma.SessionWhereInput): Prisma.SessionWhereInput | undefined =>
    visibilityFloor ? { AND: [where ?? {}, { date: { gte: visibilityFloor } }] } : where;
  const throughSession = visibilityFloor ? { session: { date: { gte: visibilityFloor } } } : null;
  const attendeeInWindow = (where?: Prisma.SessionAttendeeWhereInput): Prisma.SessionAttendeeWhereInput | undefined =>
    throughSession ? { AND: [where ?? {}, throughSession] } : where;
  const changeInWindow = (
    where?: Prisma.SessionAttendanceChangeWhereInput,
  ): Prisma.SessionAttendanceChangeWhereInput | undefined =>
    throughSession ? { AND: [where ?? {}, throughSession] } : where;
  const paymentInWindow = (where?: Prisma.PaymentWhereInput): Prisma.PaymentWhereInput | undefined =>
    throughSession ? { AND: [where ?? {}, throughSession] } : where;
  const expenseInWindow = (where?: Prisma.ExpenseWhereInput): Prisma.ExpenseWhereInput | undefined =>
    visibilityFloor ? { AND: [where ?? {}, { date: { gte: visibilityFloor } }] } : where;
  // The page's language (AA13, D-AA13-3): a catalog entry's bilingual name is
  // resolved here into the flat `.name` every list and picker expects (M13,
  // docs/01-data-model.md "Academic catalog layer").
  const { locale } = ctx;

  return {
    centerId,

    /** The window floor this object applies (SEC-62) — `null` when unbounded. */
    visibilityFloor,

    memberships: {
      list: (args?: {
        where?: Prisma.MembershipWhereInput;
        orderBy?: Prisma.MembershipOrderByWithRelationInput;
        include?: Prisma.MembershipInclude;
      }) =>
        prisma.membership.findMany({
          where: scopedWhere(centerId, args?.where),
          orderBy: args?.orderBy,
          include: args?.include,
        }),

      /**
       * Users & Roles' list (R9): centre staff only — OWNER, MANAGER,
       * RECEPTIONIST, ACCOUNTANT. Teachers are managed on the Teachers page
       * (`teachers.list` below), never here.
       */
      listStaffWithUser: (where?: Prisma.MembershipWhereInput) =>
        prisma.membership.findMany({
          where: scopedWhere(centerId, staffMembershipFilter(where)),
          orderBy: [{ role: "asc" }, { createdAt: "asc" }],
          include: { user: true },
        }),

      count: (where?: Prisma.MembershipWhereInput) =>
        prisma.membership.count({ where: scopedWhere(centerId, where) }),

      findById: (id: string) => scopedFindById(prisma.membership, centerId, id),

      requireById: (id: string) =>
        requireScopedById(prisma.membership, centerId, id, "Membership"),

      create: (data: Omit<Prisma.MembershipUncheckedCreateInput, "centerId">) =>
        prisma.membership.create({ data: scopedData(centerId, data) }),

      update: (id: string, data: Prisma.MembershipUpdateManyMutationInput) =>
        prisma.membership.updateMany({
          where: scopedWhere(centerId, { id }),
          data,
        }),
    },

    // BUG4 (D-BUG4-5): never the link of a change of Owner — it is KayEdu's
    // (`BRANCH_INVITATION`), so no branch lists, opens or changes one.
    invitations: {
      list: (where?: Prisma.InvitationWhereInput) =>
        prisma.invitation.findMany({
          where: scopedWhere(centerId, { ...where, ...BRANCH_INVITATION }),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),

      /** Users & Roles' pending list (R9): staff roles only, see `staff-filter.ts`. */
      listStaff: (where?: Prisma.InvitationWhereInput) =>
        prisma.invitation.findMany({
          where: scopedWhere(centerId, staffInvitationFilter(where)),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),

      findById: (id: string) =>
        prisma.invitation.findFirst({ where: scopedWhere(centerId, { id, ...BRANCH_INVITATION }) }),

      create: (data: Omit<Prisma.InvitationUncheckedCreateInput, "centerId">) =>
        prisma.invitation.create({ data: scopedData(centerId, data) }),

      update: (id: string, data: Prisma.InvitationUpdateManyMutationInput) =>
        prisma.invitation.updateMany({
          where: scopedWhere(centerId, { id, ...BRANCH_INVITATION }),
          data,
        }),

      updateMany: (
        where: Prisma.InvitationWhereInput,
        data: Prisma.InvitationUpdateManyMutationInput,
      ) =>
        prisma.invitation.updateMany({
          where: scopedWhere(centerId, { ...where, ...BRANCH_INVITATION }),
          data,
        }),
    },

    /**
     * Teachers are Memberships with role TEACHER (CLAUDE.md rule 4) — the
     * person is a global User, their relationship to this center is the row
     * below. Every helper pins the role as well as the center, so a staff
     * membership can never be edited through a teacher screen.
     */
    teachers: {
      list: (where?: Prisma.MembershipWhereInput) =>
        prisma.membership.findMany({
          where: scopedWhere(centerId, { ...where, role: TEACHER }),
          orderBy: [{ active: "desc" }, { createdAt: "desc" }],
          include: { user: true },
        }),

      /**
       * The list screen: a lean select (never the whole User row), paged. AA14
       * (U1): with a `query`, only who `lib/search.ts` finds, in its order.
       */
      search: async (args: {
        query?: string;
        where?: Prisma.MembershipWhereInput;
        take: number;
        skip?: number;
      }) => {
        if (args.query?.trim()) {
          const matches = await teacherMatches(prisma, centerId, { query: args.query, where: args.where, locale: ctx.locale });
          const ids = matches.slice(args.skip ?? 0, (args.skip ?? 0) + args.take).map((row) => row.id);
          const rows = await prisma.membership.findMany({
            where: scopedWhere(centerId, { id: { in: ids }, role: TEACHER }),
            select: TEACHER_LIST_SELECT,
          });
          return inIdOrder(ids, rows);
        }
        return prisma.membership.findMany({
          where: scopedWhere(centerId, { ...args.where, role: TEACHER }),
          orderBy: [{ active: "desc" }, { createdAt: "desc" }],
          select: TEACHER_LIST_SELECT,
          take: args.take,
          skip: args.skip,
        });
      },

      count: (where?: Prisma.MembershipWhereInput) =>
        prisma.membership.count({
          where: scopedWhere(centerId, { ...where, role: TEACHER }),
        }),

      /**
       * Y7 — the subjects, grades and (AA4) education systems any class at this
       * branch has ever had (inactive and deactivated classes included): what
       * the Teachers list's filters offer. Ids only, this `centerId` only.
       */
      taughtSubjectAndGradeIds: async () => {
        const rows = await prisma.classGroup.findMany({
          where: scopedWhere(centerId),
          distinct: ["subjectId", "gradeId", "educationSystemId"],
          select: { subjectId: true, gradeId: true, educationSystemId: true },
        });
        return {
          subjectIds: new Set(rows.flatMap((row) => (row.subjectId ? [row.subjectId] : []))),
          gradeIds: new Set(rows.flatMap((row) => (row.gradeId ? [row.gradeId] : []))),
          systemIds: new Set(rows.flatMap((row) => (row.educationSystemId ? [row.educationSystemId] : []))),
        };
      },

      findById: (id: string) =>
        prisma.membership.findFirst({
          where: scopedWhere(centerId, { id, role: TEACHER }),
          include: { user: true },
        }),

      findByUserId: (userId: string) =>
        prisma.membership.findFirst({
          where: scopedWhere(centerId, { userId, role: TEACHER }),
          include: { user: true },
        }),

      create: (data: Omit<Prisma.MembershipUncheckedCreateInput, "centerId">) =>
        prisma.membership.create({ data: scopedData(centerId, data) }),

      update: (
        id: string,
        data: Omit<Prisma.MembershipUncheckedUpdateManyInput, "centerId">,
      ) =>
        prisma.membership.updateMany({
          where: scopedWhere(centerId, { id, role: TEACHER }),
          data,
        }),

      remove: (id: string) =>
        prisma.membership.deleteMany({
          where: scopedWhere(centerId, { id, role: TEACHER }),
        }),
    },

    /**
     * D-W31 — a count only, for the delete guard: a hard delete of a teacher
     * must not cascade attempts away (a student's: `student-bulk.ts`).
     * Centre staff read nothing else about assessments (D-W11).
     */
    assessmentAttempts: {
      countOwnedByTeacher: (teacherUserId: string) =>
        prisma.assessment.count({ where: scopedWhere(centerId, { teacherMembership: { userId: teacherUserId } }) }),
    },

    students: {
      count: (where?: Prisma.StudentProfileWhereInput) =>
        prisma.studentProfile.count({ where: scopedWhere(centerId, where) }),

      list: (where?: Prisma.StudentProfileWhereInput) =>
        prisma.studentProfile.findMany({
          where: scopedWhere(centerId, where),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: { user: true },
        }),

      /**
       * The list screen: filtered, ordered and paged in the database, with a
       * lean `select` — never the whole `User`/`Grade` row for a list of
       * potentially thousands (docs/02-architecture.md §14). AA14 (U1): with a
       * `query`, only who `lib/search.ts` finds, in its order (exact code, code
       * prefix, exact phone, phone, name).
       */
      search: async (args: {
        query?: string;
        options?: StudentSearchOptions;
        where?: Prisma.StudentProfileWhereInput;
        take: number;
        skip?: number;
      }) => {
        if (args.query?.trim()) {
          const matches = await studentMatches(prisma, centerId, {
            query: args.query,
            options: args.options,
            where: args.where,
            locale: ctx.locale,
          });
          const ids = matches.slice(args.skip ?? 0, (args.skip ?? 0) + args.take).map((row) => row.id);
          const rows = await prisma.studentProfile.findMany({
            where: scopedWhere(centerId, { id: { in: ids } }),
            select: studentListSelect(centerId),
          });
          return inIdOrder(ids, rows);
        }
        return prisma.studentProfile.findMany({
          where: scopedWhere(centerId, args.where),
          orderBy: [{ active: "desc" }, { studentCode: "asc" }],
          select: studentListSelect(centerId),
          take: args.take,
          skip: args.skip,
        });
      },

      /** ADD7: the ids of a filtered list, in its own order, for "Select all" — never more than `take`. */
      idsOf: (where: Prisma.StudentProfileWhereInput, take: number) =>
        prisma.studentProfile
          .findMany({
            where: scopedWhere(centerId, where),
            orderBy: [{ active: "desc" }, { studentCode: "asc" }],
            select: { id: true },
            take,
          })
          .then((rows) => rows.map((row) => row.id)),

      /** AA14 (U1): every match of a query as light rows, ordered — for a list merged across branches. */
      matches: (args: { query: string; options?: StudentSearchOptions; where?: Prisma.StudentProfileWhereInput }) =>
        studentMatches(prisma, centerId, { ...args, locale: ctx.locale }),

      /** The distinct education systems on file among the matching students (AA4 — the teacher's filter). */
      systemsOf: (where: Prisma.StudentProfileWhereInput) =>
        prisma.studentProfile
          .findMany({
            where: scopedWhere(centerId, { AND: [where, { educationSystemId: { not: null } }] }),
            distinct: ["educationSystemId"],
            select: {
              educationSystem: {
                select: {
                  id: true,
                  nameAr: true,
                  nameEn: true,
                  selections: { where: { centerId }, select: { displayNameAr: true, displayNameEn: true }, take: 1 },
                },
              },
            },
          })
          .then((rows) => rows.flatMap((row) => (row.educationSystem ? [row.educationSystem] : []))),

      /** The distinct grades on file among the matching students, with this centre's own names (AA2 — the teacher's Grade filter). */
      gradesOf: (where: Prisma.StudentProfileWhereInput) =>
        prisma.studentProfile
          .findMany({
            where: scopedWhere(centerId, { AND: [where, { gradeId: { not: null } }] }),
            distinct: ["gradeId"],
            select: {
              grade: {
                select: {
                  id: true,
                  nameAr: true,
                  nameEn: true,
                  sortOrder: true,
                  selections: { where: { centerId }, select: { displayNameAr: true, displayNameEn: true }, take: 1 },
                },
              },
            },
          })
          .then((rows) => rows.flatMap((row) => (row.grade ? [row.grade] : []))),

      findById: (id: string) =>
        scopedFindById(prisma.studentProfile, centerId, id),

      findDetailById: (id: string) =>
        prisma.studentProfile.findFirst({
          where: scopedWhere(centerId, { id }),
          include: {
            user: true,
            grade: { include: { selections: { where: { centerId } } } },
            educationSystem: { include: { selections: { where: { centerId } } } },
          },
        }),

      findByUserId: (userId: string) =>
        prisma.studentProfile.findFirst({
          where: scopedWhere(centerId, { userId }),
        }),

      /**
       * F4 — the students whose own account grade is set and differs from the
       * grade this branch has on file (the "Grade differs from account" chip).
       * A raw join because Prisma cannot compare a column to another table's;
       * `centerId` is bound in the statement itself, so it can only ever name
       * this branch's profiles.
       */
      idsGradeDiffersFromAccount: async (): Promise<string[]> => {
        const rows = await prisma.$queryRaw<{ id: string }[]>`
          SELECT sp."id" FROM "StudentProfile" sp
          JOIN "User" u ON u."id" = sp."userId"
          WHERE sp."centerId" = ${centerId}
            AND u."gradeId" IS NOT NULL
            AND (sp."gradeId" IS NULL OR sp."gradeId" <> u."gradeId")`;
        return rows.map((row) => row.id);
      },

      /** The exact-match lookup a scanned ID-card QR resolves through (M5). AA9: with the grade and system (the desk's facts). */
      findByCode: (studentCode: string) =>
        prisma.studentProfile.findFirst({
          where: scopedWhere(centerId, { studentCode }),
          include: {
            user: true,
            grade: { include: { selections: { where: { centerId } } } },
            educationSystem: { include: { selections: { where: { centerId } } } },
          },
        }),

      requireById: (id: string) =>
        requireScopedById(prisma.studentProfile, centerId, id, "StudentProfile"),

      create: (
        data: Omit<Prisma.StudentProfileUncheckedCreateInput, "centerId">,
      ) => prisma.studentProfile.create({ data: scopedData(centerId, data) }),

      update: (
        id: string,
        data: Omit<Prisma.StudentProfileUncheckedUpdateManyInput, "centerId">,
      ) =>
        prisma.studentProfile.updateMany({
          where: scopedWhere(centerId, { id }),
          data,
        }),

      remove: (id: string) =>
        prisma.studentProfile.deleteMany({
          where: scopedWhere(centerId, { id }),
        }),
    },

    /**
     * F4 — this branch's bulk grade promotions (reads). The writes are
     * `lib/db/promotion.ts`'s `confirmGradePromotion` / `undoGradePromotion`,
     * which take this same `centerId` and run in one transaction; the old
     * one-click `promoteGrade` that lived here is gone.
     */
    gradePromotions: {
      recent: (take = 10) =>
        prisma.gradePromotionBatch.findMany({
          where: scopedWhere(centerId),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take,
          include: {
            _count: { select: { items: true } },
            fromGrade: { include: { selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
            toGrade: { include: { selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
          },
        }),

      /** The one batch an Undo may touch: the latest not yet undone. */
      latestOpen: () =>
        prisma.gradePromotionBatch.findFirst({
          where: scopedWhere(centerId, { undoneAt: null }),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: {
            _count: { select: { items: true } },
            fromGrade: { include: { selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
            toGrade: { include: { selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
          },
        }),
    },

    /**
     * Teacher/class block-list (spec §5 "Blocking"). `refId` is the teacher's
     * User id for scope TEACHER; `blockedUserId` is the student's User id.
     * Enforcement on enrol/add lands with M4/M5 — `isBlocked()` is the seam.
     */
    studentBlocks: {
      list: (where?: Prisma.StudentBlockWhereInput) =>
        prisma.studentBlock.findMany({
          where: scopedWhere(centerId, where),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),

      count: (where?: Prisma.StudentBlockWhereInput) =>
        prisma.studentBlock.count({ where: scopedWhere(centerId, where) }),

      findById: (id: string) =>
        scopedFindById(prisma.studentBlock, centerId, id),

      isBlocked: async (
        scope: "TEACHER" | "CLASS",
        refId: string,
        blockedUserId: string,
      ) =>
        (await prisma.studentBlock.count({
          where: scopedWhere(centerId, { scope, refId, blockedUserId }),
        })) > 0,

      /**
       * How many blocks each of these refs (teacher User ids) carries — one
       * grouped query instead of fetching every block row in the center just
       * to count them in memory (docs/02-architecture.md §14).
       */
      countByRef: async (
        scope: "TEACHER" | "CLASS",
        refIds: string[],
      ): Promise<Map<string, number>> => {
        if (refIds.length === 0) return new Map();
        const rows = await prisma.studentBlock.groupBy({
          by: ["refId"],
          where: scopedWhere(centerId, { scope, refId: { in: refIds } }),
          _count: { refId: true },
        });
        return new Map(rows.map((row) => [row.refId, row._count.refId]));
      },

      create: (data: Omit<Prisma.StudentBlockUncheckedCreateInput, "centerId">) =>
        prisma.studentBlock.create({ data: scopedData(centerId, data) }),

      remove: (id: string) =>
        prisma.studentBlock.deleteMany({ where: scopedWhere(centerId, { id }) }),
    },

    /**
     * A student's link to a class (M4). Capacity and duplicate-enrollment
     * checks live in the Server Action, right beside the `StudentBlock`
     * (scope CLASS) check — both are re-verified against this center, never
     * trusted from the form.
     */
    enrollments: {
      count: (where?: Prisma.EnrollmentWhereInput) =>
        prisma.enrollment.count({ where: scopedWhere(centerId, where) }),

      countActive: (classGroupId: string) =>
        prisma.enrollment.count({
          where: scopedWhere(centerId, {
            classGroupId,
            status: ACTIVE_ENROLLMENT,
          }),
        }),

      listForStudent: (studentProfileId: string) =>
        prisma.enrollment.findMany({
          where: scopedWhere(centerId, { studentProfileId }),
          orderBy: [{ enrolledAt: "desc" }, { id: "desc" }],
          include: {
            classGroup: {
              include: {
                subject: { include: { selections: { where: { centerId } } } },
                grade: { include: { selections: { where: { centerId } } } },
                educationSystem: { include: { selections: { where: { centerId } } } },
                teacher: true,
              },
            },
          },
        }),

      /** The roster a class detail page renders — lean, this page's own students. */
      listForClass: (classGroupId: string) =>
        prisma.enrollment.findMany({
          where: scopedWhere(centerId, { classGroupId }),
          orderBy: [{ enrolledAt: "asc" }, { id: "asc" }],
          include: {
            studentProfile: { include: { user: true } },
          },
        }),

      /** Active or blocked — what "already on this roster" actually means. */
      findExisting: (classGroupId: string, studentProfileId: string) =>
        prisma.enrollment.findFirst({
          where: scopedWhere(centerId, {
            classGroupId,
            studentProfileId,
            status: { in: EXISTING_ENROLLMENT_STATUSES },
          }),
        }),

      /**
       * Any row for this pair, any status — including REMOVED. The table has
       * a hard @@unique([studentProfileId, classGroupId]), so a student who
       * was removed from a class still owns that row forever; re-enrolling
       * must reactivate it rather than insert a second one.
       */
      findAny: (classGroupId: string, studentProfileId: string) =>
        prisma.enrollment.findFirst({
          where: scopedWhere(centerId, { classGroupId, studentProfileId }),
        }),

      findById: (id: string) => scopedFindById(prisma.enrollment, centerId, id),

      create: (data: Omit<Prisma.EnrollmentUncheckedCreateInput, "centerId">) =>
        prisma.enrollment.create({ data: scopedData(centerId, data) }),

      reactivate: (id: string) => {
        const now = new Date();
        return prisma.enrollment.updateMany({
          where: scopedWhere(centerId, { id }),
          data: { status: ACTIVE_ENROLLMENT, enrolledAt: now, activeSince: now, leftByStudentAt: null },
        });
      },

      // `leftByStudentAt` (U8) describes a student-ended REMOVED row only, so
      // any other status clears it; a staff removal of a live row leaves it null.
      // Z4 (D-Z04): ending (REMOVED, BLOCKED) expects them at nothing from now
      // on; becoming ACTIVE again (an unblock) starts a new period — only for a
      // row that was not already ACTIVE, so a live period is never moved.
      setStatus: (id: string, status: Prisma.EnrollmentUncheckedUpdateManyInput["status"]) =>
        status === ACTIVE_ENROLLMENT
          ? prisma.enrollment.updateMany({
              where: scopedWhere(centerId, { id, status: { not: ACTIVE_ENROLLMENT } }),
              data: { status: ACTIVE_ENROLLMENT, activeSince: new Date(), leftByStudentAt: null },
            })
          : prisma.enrollment.updateMany({
              where: scopedWhere(centerId, { id }),
              data: status === "REMOVED" ? { status } : { status, leftByStudentAt: null },
            }),
    },

    attendees: {
      count: (where?: Prisma.SessionAttendeeWhereInput) =>
        prisma.sessionAttendee.count({ where: scopedWhere(centerId, attendeeInWindow(where)) }),

      findById: (id: string) =>
        prisma.sessionAttendee.findFirst({ where: scopedWhere(centerId, attendeeInWindow({ id })) }),

      /** The full row a session-detail action needs to check/audit against. */
      findDetailById: (id: string) =>
        prisma.sessionAttendee.findFirst({
          where: scopedWhere(centerId, attendeeInWindow({ id })),
          include: {
            studentProfile: { include: { user: true } },
            payments: { orderBy: [{ recordedAt: "desc" }, { id: "desc" }] },
          },
        }),

      /** Existing roster row for (session, student) — null if never marked. */
      findExisting: (sessionId: string, studentProfileId: string) =>
        prisma.sessionAttendee.findFirst({
          where: scopedWhere(centerId, attendeeInWindow({ sessionId, studentProfileId })),
        }),

      /**
       * "Absent N times in a row" for one class (M5/M10) — counted back only
       * as far as the window floor (SEC-62), so an absence older than what
       * this role may read is never revealed as a count either.
       */
      absenceStreak: (classGroupId: string, studentProfileId: string, uptoDate: Date) =>
        consecutiveAbsenceCount(prisma, centerId, classGroupId, studentProfileId, uptoDate, visibilityFloor),
    },

    /**
     * Live-session attendance status changes (R2) — read-only here; the only
     * writer is `lib/db/attendance.ts`'s `changeAttendanceStatus`, inside the
     * same transaction as the change (and any void) it records.
     */
    attendanceChanges: {
      count: (where?: Prisma.SessionAttendanceChangeWhereInput) =>
        prisma.sessionAttendanceChange.count({ where: scopedWhere(centerId, changeInWindow(where)) }),

      findById: (id: string) =>
        prisma.sessionAttendanceChange.findFirst({ where: scopedWhere(centerId, changeInWindow({ id })) }),

      /** The receipt's "Changes during session" rows, oldest first, names resolved. */
      listForSession: async (sessionId: string) => {
        // SEC-62: a session before the window has no readable change log.
        if (visibilityFloor) {
          const visible = await prisma.session.count({ where: scopedWhere(centerId, sessionInWindow({ id: sessionId })) });
          if (visible === 0) return [];
        }
        return listSessionAttendanceChanges(prisma, centerId, sessionId);
      },
    },

    payments: {
      count: (where?: Prisma.PaymentWhereInput) =>
        prisma.payment.count({ where: scopedWhere(centerId, paymentInWindow(where)) }),

      findById: (id: string) =>
        prisma.payment.findFirst({ where: scopedWhere(centerId, paymentInWindow({ id })) }),

      /** The one active (not voided, not refunded) payment on a roster row, if any. */
      findActiveForAttendee: (sessionAttendeeId: string) =>
        prisma.payment.findFirst({
          where: scopedWhere(centerId, paymentInWindow({ sessionAttendeeId, voided: false, refunded: false })),
          select: { id: true },
        }),
    },

    /**
     * The refunds ledger (M14, spec §4.1 item 12) — read-only here; the
     * write path (`lib/db/refunds.ts`'s `refundPayment`) takes `centerId`
     * directly, the same shape `recordPayment`/`voidPayment` already use,
     * since it runs inside the same transaction as the Server Action's
     * audit write.
     */
    refunds: {
      list: (take = 100) =>
        prisma.refund.findMany({
          where: scopedWhere(
            centerId,
            visibilityFloor ? { refundedAt: { gte: visibilityFloor } } : undefined,
          ),
          orderBy: [{ refundedAt: "desc" }, { id: "desc" }],
          take,
          include: {
            payment: {
              include: {
                studentProfile: { include: { user: true } },
                fastName: true,
                session: {
                  include: {
                    classGroup: {
                      include: {
                        subject: { include: { selections: { where: { centerId } } } },
                        grade: { include: { selections: { where: { centerId } } } },
                        educationSystem: { include: { selections: { where: { centerId } } } },
                      },
                    },
                    // R5 — a one-time session's own subject/grade (no class).
                    subject: { include: { selections: { where: { centerId } } } },
                    grade: { include: { selections: { where: { centerId } } } },
                    educationSystem: { include: { selections: { where: { centerId } } } },
                  },
                },
              },
            },
          },
        }),
    },

    /**
     * Teacher settlements (M14, spec §4.1 item 11 / §4.2 item 9) — read-only
     * here; creation and every DRAFT→APPROVED/APPROVED→PAID transition go
     * through `lib/db/settlements.ts` directly with `centerId`, the same
     * "money write takes centerId, not ScopedDb" shape as payments/refunds.
     */
    settlements: {
      /** What a teacher's deletion asks (UP2). */
      count: (where?: Prisma.SettlementWhereInput) => prisma.settlement.count({ where: scopedWhere(centerId, where) }),

      list: (where?: Prisma.SettlementWhereInput) =>
        prisma.settlement.findMany({
          where: scopedWhere(centerId, where),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: {
            session: {
              include: {
                classGroup: {
                  include: {
                    subject: { include: { selections: { where: { centerId } } } },
                    grade: { include: { selections: { where: { centerId } } } },
                    educationSystem: { include: { selections: { where: { centerId } } } },
                  },
                },
                // R5 — a one-time session's own subject/grade (no class).
                subject: { include: { selections: { where: { centerId } } } },
                grade: { include: { selections: { where: { centerId } } } },
                educationSystem: { include: { selections: { where: { centerId } } } },
              },
            },
          },
        }),

      findById: (id: string) => scopedFindById(prisma.settlement, centerId, id),

      /** A single session's settlement, if one was drafted (carved out of the window). */
      findForSession: (sessionId: string) =>
        prisma.settlement.findFirst({ where: scopedWhere(centerId, { sessionId }) }),

      /**
       * Y12 (D-Y12) — the day view's sessions: every session dated in
       * [from, to] (one teacher's, when given), oldest first. They are
       * **sessions**, so the data-visibility window applies like on every
       * session read (rule 9); the money and the settlement of each are added
       * by `lib/db/settlement-board.ts`. On the opt-out object
       * (`scopedIgnoringVisibilityWindow(ctx, "settlement")`) it is the slip's
       * read of a paid session's record.
       */
      boardSessions: (args: { from?: Date; to?: Date; teacherId?: string; sessionId?: string }) =>
        prisma.session.findMany({
          where: scopedWhere(
            centerId,
            sessionInWindow({
              ...(args.from || args.to ? { date: { gte: args.from, lte: args.to } } : {}),
              ...(args.teacherId ? { teacherId: args.teacherId } : {}),
              ...(args.sessionId ? { id: args.sessionId } : {}),
            }),
          ),
          orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
          select: boardSessionSelect(centerId),
          // A month of a busy branch is a few hundred; the range is capped too.
          take: 3000,
        }),

      /**
       * Y12 (D-Y12 item 5) — the Older settlements panel: every legacy
       * DRAFT/APPROVED settlement (finished there until none are left) and
       * every PAID **period** settlement (read-only history). Carved out of
       * the window like every settlement read.
       */
      listOlder: () =>
        prisma.settlement.findMany({
          where: scopedWhere(centerId, {
            OR: [{ status: { in: ["DRAFT", "APPROVED"] } }, { status: "PAID", sessionId: null }],
          } satisfies Prisma.SettlementWhereInput),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: {
            session: { select: { date: true, ...sessionLabelSelect(centerId) } },
            parts: { select: { paymentMethodId: true, methodLabelSnapshot: true, amount: true }, orderBy: { position: "asc" } },
          },
          take: 200,
        }),
    },

    // ── Academic / config master data (docs/01-data-model.md §2) ───────────
    // Same shape for every entity: scoped list, scoped lookup, scoped write.
    // `update`/`remove` go through updateMany/deleteMany with a scoped where so
    // an id from another center matches zero rows instead of the wrong one.

    rooms: {
      list: (where?: Prisma.RoomWhereInput) =>
        prisma.room.findMany({
          where: scopedWhere(centerId, where),
          orderBy: [{ active: "desc" }, { name: "asc" }],
        }),

      count: (where?: Prisma.RoomWhereInput) =>
        prisma.room.count({ where: scopedWhere(centerId, where) }),

      findById: (id: string) => scopedFindById(prisma.room, centerId, id),

      create: (data: Omit<Prisma.RoomUncheckedCreateInput, "centerId">) =>
        prisma.room.create({ data: scopedData(centerId, data) }),

      update: (id: string, data: Omit<Prisma.RoomUncheckedUpdateManyInput, "centerId">) =>
        prisma.room.updateMany({ where: scopedWhere(centerId, { id }), data }),

      remove: (id: string) =>
        prisma.room.deleteMany({ where: scopedWhere(centerId, { id }) }),
    },

    /**
     * Joinable rooms (R3, docs/01 "Config layer"). Reads only — every link
     * write (and its "in use" refusal) goes through `lib/db/room-sets.ts`,
     * which owns normalization, the same-centre rule and the self-link
     * refusal; a generic `create`/`remove` here would be a way around them.
     */
    roomLinks: {
      list: () => loadRoomLinks(prisma, centerId),
    },

    /** The extra rooms of each class (R3) — reads only, see `roomLinks`. */
    classGroupRooms: {
      /** How many classes use this room as an extra room (a delete blocker). */
      countForRoom: (roomId: string) =>
        prisma.classGroupRoom.count({ where: scopedWhere(centerId, { roomId }) }),

      listForClass: (classGroupId: string) =>
        prisma.classGroupRoom.findMany({
          where: scopedWhere(centerId, { classGroupId }),
          include: { room: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
    },

    /** The extra rooms of each session (R3) — reads only, see `roomLinks`. */
    sessionRooms: {
      /** How many sessions use this room as an extra room (a delete blocker — the whole history). */
      countForRoom: (roomId: string) =>
        prisma.sessionRoom.count({ where: scopedWhere(centerId, { roomId }) }),

      listForSession: (sessionId: string) =>
        prisma.sessionRoom.findMany({
          where: scopedWhere(centerId, { sessionId }),
          include: { room: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
    },

    /**
     * Payment methods (R1) — reads only. Every state change (create, rename,
     * activate/deactivate, delete) goes through `lib/db/payment-methods.ts`,
     * which owns the "at least one active method" and "referenced → deactivate,
     * never delete" rules; a generic `update`/`remove` here would be a way
     * around both.
     */
    /**
     * Workbooks (Y13, D-Y13) — read-only here; every write goes through
     * `lib/db/workbooks.ts` with `centerId` (the money-writer shape), and the
     * balances (on hand, sold, the teacher's position) are computed there
     * over the whole history (`workbookFigures`) — a balance is a current
     * position, not a historical read. The **row lists** obey the data
     * window (rule 9): stock movements by `recordedAt`, sales by `soldAt`.
     * Teacher payments are payout records and share the settlement
     * carve-out (docs/01 §7), so they are never windowed.
     *
     * Z6 (D-Z06 item 6): a soft-deleted workbook leaves every list, picker
     * and page here (`deletedAt: null`); its sales, movements and payments
     * are still read by their own helpers and by analytics.
     */
    workbooks: {
      /** Every one, the deleted ones too: what a teacher's deletion asks (UP2). */
      countEver: (where?: Prisma.WorkbookWhereInput) => prisma.workbook.count({ where: scopedWhere(centerId, where) }),

      list: (where?: Prisma.WorkbookWhereInput) =>
        prisma.workbook.findMany({
          where: scopedWhere(centerId, { ...where, deletedAt: null }),
          orderBy: [{ active: "desc" }, { title: "asc" }, { id: "asc" }],
          include: { classGroup: sessionLabelSelect(centerId).classGroup },
        }),

      findById: (id: string) =>
        prisma.workbook.findFirst({
          where: scopedWhere(centerId, { id, deletedAt: null }),
          include: { classGroup: sessionLabelSelect(centerId).classGroup },
        }),

      count: (where?: Prisma.WorkbookWhereInput) =>
        prisma.workbook.count({ where: scopedWhere(centerId, { ...where, deletedAt: null }) }),
    },

    workbookStockMovements: {
      listForWorkbook: (workbookId: string, take = 100) =>
        prisma.workbookStockMovement.findMany({
          where: scopedWhere(centerId, {
            workbookId,
            ...(visibilityFloor ? { recordedAt: { gte: visibilityFloor } } : {}),
          }),
          orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
          take,
        }),
    },

    workbookSales: {
      listForWorkbook: (workbookId: string, take = 100) =>
        prisma.workbookSale.findMany({
          where: scopedWhere(centerId, {
            workbookId,
            ...(visibilityFloor ? { soldAt: { gte: visibilityFloor } } : {}),
          }),
          orderBy: [{ soldAt: "desc" }, { id: "desc" }],
          take,
          include: {
            studentProfile: {
              select: { id: true, studentCode: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
            },
          },
        }),

      /** One sale with its workbook — the receipt. Windowed like the list. */
      findById: (id: string) =>
        prisma.workbookSale.findFirst({
          where: scopedWhere(centerId, {
            id,
            ...(visibilityFloor ? { soldAt: { gte: visibilityFloor } } : {}),
          }),
          include: {
            workbook: { select: { id: true, title: true, teacherId: true, kind: true } },
            studentProfile: {
              select: { id: true, studentCode: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
            },
          },
        }),
    },

    workbookTeacherPayments: {
      listForWorkbook: (workbookId: string, take = 100) =>
        prisma.workbookTeacherPayment.findMany({
          where: scopedWhere(centerId, { workbookId }),
          orderBy: [{ paidAt: "desc" }, { id: "desc" }],
          take,
        }),
    },

    paymentMethods: {
      /** Settings list: active first, then picker order. */
      list: () =>
        prisma.centerPaymentMethod.findMany({
          where: scopedWhere(centerId),
          orderBy: [{ active: "desc" }, ...PAYMENT_METHOD_ORDER],
        }),

      /** What a payment picker offers — active only, in the branch's own order. */
      listActive: () => listActivePaymentMethods(prisma, centerId),

      findById: (id: string) =>
        scopedFindById(prisma.centerPaymentMethod, centerId, id),
    },

    /**
     * The academic catalog (M13, docs/01-data-model.md "Academic catalog
     * layer"). These three no longer author rows — `list`/`findById` read
     * this centre's own `CenterCatalogSelection` picks joined with the
     * global catalog entry, resolved into the same flat `{ id, active,
     * name, ... }` shape every existing consumer already expects (`name` is
     * resolved by `lib/catalog.ts`'s `catalogLabel`: the centre's override in
     * the page's language if it set one, else the catalog entry's own name
     * in that language). `findById` returning non-null **is** the tenant
     * boundary: a catalog id this centre never selected resolves to
     * nothing, exactly like an id from another centre used to. Selecting,
     * renaming and deselecting go through `lib/db/catalog.ts` directly
     * (`app/[locale]/(center)/settings/actions.ts`), since they are a
     * materially different write shape than "author a new row."
     *
     * **`list({ active: true })` is the picker list (R8):** a pick the centre
     * switched off *and* an entry the platform deactivated are both left out.
     * `list()` / `findById` still return them — that is what lets a class, a
     * session or a student that already uses a deactivated entry keep
     * resolving its name; each row carries `catalogActive` for callers that
     * need to tell the two apart.
     */
    educationSystems: {
      list: async (opts?: { active?: boolean }) => {
        const rows = await catalog.centerEducationSystems(prisma, centerId);
        return rows
          .filter((row) => (opts?.active ? row.active && row.catalogActive : true))
          .map((row) => ({ ...row, name: catalogLabel(locale, row, row) }));
      },

      findById: async (id: string) => {
        const row = await catalog.centerEducationSystemById(prisma, centerId, id);
        return row ? { ...row, name: catalogLabel(locale, row, row) } : null;
      },
    },

    grades: {
      list: async (opts?: { active?: boolean }) => {
        const rows = await catalog.centerGrades(prisma, centerId);
        return rows
          .filter((row) => (opts?.active ? row.active && row.catalogActive : true))
          .map((row) => ({ ...row, name: catalogLabel(locale, row, row) }));
      },

      findById: async (id: string) => {
        const row = await catalog.centerGradeById(prisma, centerId, id);
        return row ? { ...row, name: catalogLabel(locale, row, row) } : null;
      },
    },

    subjects: {
      list: async (opts?: { active?: boolean }) => {
        const rows = await catalog.centerSubjects(prisma, centerId);
        return rows
          .filter((row) => (opts?.active ? row.active && row.catalogActive : true))
          .map((row) => ({ ...row, name: catalogLabel(locale, row, row) }));
      },

      findById: async (id: string) => {
        const row = await catalog.centerSubjectById(prisma, centerId, id);
        return row ? { ...row, name: catalogLabel(locale, row, row) } : null;
      },
    },

    /**
     * Classes (M4) — reads only since R4. Every class write (create, edit,
     * slots, deactivate, reactivate, delete) goes through
     * `lib/db/class-sessions.ts`, which owns the class's sessions; a generic
     * `create`/`update`/`remove` here would be a way around that engine.
     */
    classGroups: {
      count: (where?: Prisma.ClassGroupWhereInput) =>
        prisma.classGroup.count({ where: scopedWhere(centerId, where) }),

      list: (where?: Prisma.ClassGroupWhereInput) =>
        prisma.classGroup.findMany({
          where: scopedWhere(centerId, where),
          orderBy: [{ active: "desc" }, { createdAt: "desc" }],
          include: {
            subject: { include: { selections: { where: { centerId } } } },
            grade: { include: { selections: { where: { centerId } } } },
            educationSystem: { include: { selections: { where: { centerId } } } },
            room: true,
          },
        }),

      /** The list screen: a lean select, filtered, ordered and paged. */
      search: (args: {
        where?: Prisma.ClassGroupWhereInput;
        take: number;
        skip?: number;
      }) =>
        prisma.classGroup.findMany({
          where: scopedWhere(centerId, args.where),
          orderBy: [{ active: "desc" }, { createdAt: "desc" }],
          select: classListSelect(centerId),
          take: args.take,
          skip: args.skip,
        }),

      findById: (id: string) => scopedFindById(prisma.classGroup, centerId, id),

      findDetailById: (id: string) =>
        prisma.classGroup.findFirst({
          where: scopedWhere(centerId, { id }),
          include: classDetailInclude(centerId),
        }),

      /**
       * AA5 (T13) — every class "Copy to next term" can pick, deactivated ones
       * included: its name's parts, teacher, term, period and roster size.
       */
      listForTermCopy: () =>
        prisma.classGroup.findMany({
          where: scopedWhere(centerId),
          orderBy: [{ startDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            active: true,
            teacherId: true,
            gradeId: true,
            educationSystemId: true,
            termId: true,
            startDate: true,
            endDate: true,
            subject: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
            grade: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
            educationSystem: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
            _count: { select: { enrollments: { where: { status: "ACTIVE" } } } },
          },
        }),

      /** ADD7 (decision 8) — the Students page's Teacher and Class filters: every class by name and teacher, the active first. */
      listForFilter: () =>
        prisma.classGroup.findMany({
          where: scopedWhere(centerId),
          orderBy: [{ active: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            active: true,
            teacherId: true,
            subject: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
            grade: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
            educationSystem: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
          },
        }),

      /**
       * R5 — what the "New session" dialog's "For a class" mode defaults
       * from: every **active** class (a deactivated one takes no new
       * session) with its teacher, room set and weekly slots.
       */
      listForNewSession: () =>
        prisma.classGroup.findMany({
          where: scopedWhere(centerId, { active: true }),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            teacherId: true,
            roomId: true,
            extraRooms: { select: { roomId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
            schedules: {
              select: { dayOfWeek: true, startTime: true, endTime: true },
              orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
            },
            subject: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
            grade: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
            educationSystem: {
              select: {
                nameAr: true,
                nameEn: true,
                selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
              },
            },
          },
        }),
    },

    /**
     * Recurring weekly slots for a class — the Schedule Builder (docs/04 §9).
     * Reads only since R4: adding, moving or removing a slot resyncs the
     * class's sessions, so it goes through `lib/db/class-sessions.ts`'s
     * `writeClassSlot`.
     */
    classSchedules: {
      list: (classGroupId: string) =>
        prisma.classSchedule.findMany({
          where: scopedWhere(centerId, { classGroupId }),
          orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
        }),

      findById: (id: string) => scopedFindById(prisma.classSchedule, centerId, id),
    },

    /**
     * Sessions (M5): the Today's Sessions dashboard, session detail, and
     * Reception Desk all read through here. Money/attendance *writes* go
     * through `lib/db/attendance.ts`/`lib/db/payments.ts` instead, inside a
     * transaction — this object is read-only plus the plain-column session
     * lookups those actions need first.
     */
    sessions: {
      count: (where?: Prisma.SessionWhereInput) =>
        prisma.session.count({ where: scopedWhere(centerId, sessionInWindow(where)) }),

      /**
       * The dashboard: a lean select, filtered and ordered by time of day.
       * The status filter (SCHEDULED/LIVE/COMPLETED) is derived from the
       * clock, not a column (`deriveSessionDisplayStatus`), so it is applied
       * in the page after this query rather than in `where` — `take` here is
       * a defensive cap, not the real page size; the date-range filter
       * already bounds this to "one center's day/week/month", never the
       * whole table (docs/02-architecture.md §14).
       *
       * U2: a session rescheduled away (`NOT_MOVED_SESSION`) is left out
       * unless `includeMoved` — the staff Sessions list, always (AA1).
       */
      search: (args: { where?: Prisma.SessionWhereInput; includeMoved?: boolean; take?: number }) =>
        prisma.session.findMany({
          where: scopedWhere(
            centerId,
            sessionInWindow(args.includeMoved ? args.where : { ...args.where, ...NOT_MOVED_SESSION }),
          ),
          orderBy: [{ date: "asc" }, { startTime: "asc" }],
          select: { ...sessionListSelect(centerId), ...SESSION_MOVE_LINKS_SELECT },
          take: Math.min(Math.max(args.take ?? 1000, 1), 1000),
        }),

      /**
       * Z9 (D-Z09 item 1): the same rows newest first, at most `take` (capped
       * at 1000) — the last sessions of the teacher's own list (BUG8,
       * `sessionsAround`). Moved-away sessions are left out, as in `search`.
       */
      searchLatest: (args: { where?: Prisma.SessionWhereInput; take: number }) =>
        prisma.session.findMany({
          where: scopedWhere(centerId, sessionInWindow({ ...args.where, ...NOT_MOVED_SESSION })),
          orderBy: [{ date: "desc" }, { startTime: "desc" }],
          select: { ...sessionListSelect(centerId), ...SESSION_MOVE_LINKS_SELECT },
          take: Math.min(Math.max(args.take, 1), 1000),
        }),

      /** Z9: how many rows `search`/`searchLatest` would see (moved-away sessions left out). */
      countListed: (where?: Prisma.SessionWhereInput) =>
        prisma.session.count({ where: scopedWhere(centerId, sessionInWindow({ ...where, ...NOT_MOVED_SESSION })) }),

      findById: (id: string) =>
        prisma.session.findFirst({ where: scopedWhere(centerId, sessionInWindow({ id })) }),

      findDetailById: (id: string) =>
        prisma.session.findFirst({
          where: scopedWhere(centerId, sessionInWindow({ id })),
          include: sessionDetailInclude(centerId),
        }),

      /** The plain fields an edit's audit row records as "before" (reschedule, rooms, cut override). */
      findForEdit: (id: string) =>
        prisma.session.findFirst({
          where: scopedWhere(centerId, sessionInWindow({ id })),
          select: {
            classGroupId: true,
            teacherId: true,
            date: true,
            startTime: true,
            endTime: true,
            roomId: true,
            centerShareType: true,
            centerShareValue: true,
            extraRooms: { select: { roomId: true } },
          },
        }),

      /**
       * Today's non-cancelled sessions — the Reception Desk's live rail and
       * the dashboard's today list. R4: a deactivated class's sessions are
       * not on it unless they are closed records (`OPEN_CLASS_SESSION`). U2:
       * nor is a session rescheduled away (`NOT_MOVED_SESSION`).
       */
      listForDay: (date: Date) =>
        prisma.session.findMany({
          where: scopedWhere(
            centerId,
            sessionInWindow({
              date,
              status: { not: CANCELLED_STATUS },
              ...NOT_MOVED_SESSION,
              ...OPEN_CLASS_SESSION,
            }),
          ),
          orderBy: [{ startTime: "asc" }],
          select: sessionListSelect(centerId),
        }),

      /**
       * The one session field a teacher may edit from their own portal (M7,
       * spec §4.2 item 2). Pinned to `teacherId` as well as `centerId`, so a
       * teacher can never touch another teacher's session even within a
       * center they both belong to — no teacher edit-deadline setting exists
       * yet (docs/00 §5 "Attendance" M5 note), so this is unconditional.
       */
      updateDescription: (id: string, teacherId: string, description: string | null) =>
        prisma.session.updateMany({
          where: scopedWhere(centerId, { id, teacherId }),
          data: { description },
        }),
    },

    /**
     * The center's holiday calendar (docs/02 §11) — dates the class-sessions
     * engine skips. Y6: adding one cancels and tags that day's sessions and
     * removing one can restore them, so both writes live in
     * `lib/db/holidays.ts` (one transaction each, audited); this reads only.
     */
    holidays: {
      list: () =>
        prisma.holiday.findMany({
          where: scopedWhere(centerId),
          orderBy: { date: "asc" },
        }),
    },

    /**
     * The centre's term presets (R4) — reads only. Every write (and its
     * case-insensitive name rule) is `lib/db/terms.ts`'s.
     */
    terms: {
      list: () => listCenterTerms(prisma, centerId),

      /** What the class form's "Choose a term" offers. */
      listActive: () => listCenterTerms(prisma, centerId, { activeOnly: true }),

      findById: (id: string) => scopedFindById(prisma.centerTerm, centerId, id),
    },

    /** Expense categories (M6) — same shape as the other master-data entities. */
    expenseCategories: {
      list: (where?: Prisma.ExpenseCategoryWhereInput) =>
        prisma.expenseCategory.findMany({
          where: scopedWhere(centerId, where),
          orderBy: [{ active: "desc" }, { name: "asc" }],
        }),

      count: (where?: Prisma.ExpenseCategoryWhereInput) =>
        prisma.expenseCategory.count({ where: scopedWhere(centerId, where) }),

      findById: (id: string) =>
        scopedFindById(prisma.expenseCategory, centerId, id),

      create: (
        data: Omit<Prisma.ExpenseCategoryUncheckedCreateInput, "centerId">,
      ) => prisma.expenseCategory.create({ data: scopedData(centerId, data) }),

      update: (
        id: string,
        data: Omit<Prisma.ExpenseCategoryUncheckedUpdateManyInput, "centerId">,
      ) =>
        prisma.expenseCategory.updateMany({
          where: scopedWhere(centerId, { id }),
          data,
        }),

      remove: (id: string) =>
        prisma.expenseCategory.deleteMany({ where: scopedWhere(centerId, { id }) }),
    },

    /**
     * Expenses (M6, spec §4.1 item 6). Create-and-audit, never edited in
     * place and — since SEC-2b (D-24) — **never deleted**: a mistaken entry is
     * voided with a reason (`voidExpenseAction`, audited) and re-added, the
     * same "financial changes are audited" spirit as Payment/void
     * (CLAUDE.md rule 7). There is deliberately no `remove` here.
     */
    expenses: {
      count: (where?: Prisma.ExpenseWhereInput) =>
        prisma.expense.count({ where: scopedWhere(centerId, expenseInWindow(where)) }),

      /** The list screen: lean, filtered, ordered and paged. */
      search: (args: {
        where?: Prisma.ExpenseWhereInput;
        take: number;
        skip?: number;
      }) =>
        prisma.expense.findMany({
          where: scopedWhere(centerId, expenseInWindow(args.where)),
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          include: { category: true },
          take: args.take,
          skip: args.skip,
        }),

      findById: (id: string) =>
        prisma.expense.findFirst({ where: scopedWhere(centerId, expenseInWindow({ id })) }),

      create: (data: Omit<Prisma.ExpenseUncheckedCreateInput, "centerId">) =>
        prisma.expense.create({ data: scopedData(centerId, data) }),
    },

    settings: {
      get: () => prisma.centerSettings.findUnique({ where: { centerId } }),

      /**
       * Upsert, not update: a center provisioned without a settings row (or
       * one created before a column existed) must still be configurable from
       * the UI. `centerId` is unique, so this is already center-scoped.
       */
      save: (data: Prisma.CenterSettingsUncheckedUpdateInput) =>
        prisma.centerSettings.upsert({
          where: { centerId },
          update: data,
          create: {
            ...(data as Prisma.CenterSettingsUncheckedCreateInput),
            centerId,
          },
        }),
    },

    auditLogs: {
      // Y20 (D-Y20), BUG4 (D-BUG4-13): a branch's own reads never show that KayEdu came in.
      list: (take = 50) =>
        prisma.auditLog.findMany({
          where: { ...BRANCH_TRAIL_WHERE, centerId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take,
          include: { actor: true },
        }),
    },

    /**
     * A teacher's request to add a class/session at this center (M7, docs/01
     * §2 "Workflow layer"). Feeds the Approvals screen — not yet built
     * (docs/03-build-order.md M6 note); this is the write path + a read a
     * teacher's own "my requests" list uses today.
     */
    changeRequests: {
      /** `take` bounds a queue a flood could grow (SEC-25): the Approvals screen reads one page. */
      list: (
        where?: Prisma.ChangeRequestWhereInput,
        // Newest first by default (a teacher's own "my requests"); the
        // Approvals queue passes "asc" — the oldest waits at the top (F7).
        options?: { take?: number; order?: "asc" | "desc" },
      ) =>
        prisma.changeRequest
          .findMany({
            where: scopedWhere(centerId, where),
            orderBy: { createdAt: options?.order ?? "desc" },
            ...(options?.take ? { take: options.take } : {}),
          })
          // W7b (D-W37): the assistant's id never leaves the data layer — only `viaAssistant`.
          .then((rows) => rows.map(withoutAssistantId)),

      count: (where?: Prisma.ChangeRequestWhereInput) =>
        prisma.changeRequest.count({ where: scopedWhere(centerId, where) }),

      /** PENDING requests of this centre, one grouped count by type (F7). */
      countPendingByType: async () => {
        const groups = await prisma.changeRequest.groupBy({
          by: ["type"],
          where: scopedWhere(centerId, { status: PENDING_CHANGE_REQUEST }),
          _count: { _all: true },
        });
        const countOf = (type: ChangeRequestType) =>
          groups.find((group) => group.type === type)?._count._all ?? 0;
        return {
          newClass: countOf("NEW_CLASS"),
          newSession: countOf("NEW_SESSION"),
          // Y10 (D-Y10): the Approvals "Schedule changes" tab — the three schedule types together.
          scheduleChanges: countOf("RESCHEDULE_SESSION") + countOf("CANCEL_SESSION") + countOf("END_CLASS"),
          // ADD6 (D-ADD6-2): the "Private students" tab.
          privateStudents: countOf("BRING_STUDENTS"),
        };
      },

      findById: (id: string) => scopedFindById(prisma.changeRequest, centerId, id),

      /**
       * Y9 — who has a PENDING class or session request here: the Approvals
       * Teacher filter's options. One grouped read, ids only (no list loaded).
       */
      pendingRequesterIds: async () => {
        const groups = await prisma.changeRequest.groupBy({
          by: ["requestedBy"],
          where: scopedWhere(centerId, { status: PENDING_CHANGE_REQUEST }),
          take: 200,
          orderBy: { requestedBy: "asc" },
        });
        return groups.map((group) => group.requestedBy);
      },

      create: (data: Omit<Prisma.ChangeRequestUncheckedCreateInput, "centerId">) =>
        prisma.changeRequest.create({ data: scopedData(centerId, data) }),

      update: (
        id: string,
        data: Omit<Prisma.ChangeRequestUncheckedUpdateManyInput, "centerId">,
      ) =>
        prisma.changeRequest.updateMany({
          where: scopedWhere(centerId, { id }),
          data,
        }),
    },

    /**
     * A student's request to join a class (M8, `lib/db/reservations.ts`).
     * Read-only here — the Approvals screen's queue (M8.5) — because the
     * actual confirm/reject *writes* re-check blocking/capacity and touch
     * `Enrollment`/`StudentProfile` too, so they stay in
     * `lib/db/reservations.ts`'s `confirmReservation`/`rejectReservation`
     * (called with `centerId` directly, exactly like `recordPayment`/
     * `voidPayment`, not through this object).
     */
    reservations: {
      /** The Approvals queue's own section: this center's PENDING requests — one page (SEC-25). */
      listPending: (options?: { take?: number }) =>
        prisma.reservation.findMany({
          // R4: a deactivated class's requests wait, unseen, until it is
          // reactivated — `confirmReservation` refuses them meanwhile.
          where: scopedWhere(centerId, { status: PENDING_RESERVATION, classGroup: { active: true } }),
          orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
          ...(options?.take ? { take: options.take } : {}),
          include: {
            // SEC-72: the requester's name only — never a whole `User` row
            // (authId, isPlatformAdmin, contacts) in a server component.
            student: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
            classGroup: {
              include: {
                subject: { include: { selections: { where: { centerId } } } },
                grade: { include: { selections: { where: { centerId } } } },
                educationSystem: { include: { selections: { where: { centerId } } } },
              },
            },
          },
        }),

      /**
       * A teacher's own approvals queue (M15, spec §4.2 item 6): PENDING
       * requests for classes *this* teacher teaches — a separate, narrower
       * view of the same `Reservation` data the centre's own queue reads,
       * never a parallel workflow.
       */
      listPendingForTeacher: (teacherId: string) =>
        prisma.reservation.findMany({
          where: scopedWhere(centerId, {
            status: PENDING_RESERVATION,
            classGroup: { teacherId, active: true },
          }),
          orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
          include: {
            // SEC-72: the requester's name only — never a whole `User` row
            // (authId, isPlatformAdmin, contacts) in a server component.
            student: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
            classGroup: {
              include: {
                subject: { include: { selections: { where: { centerId } } } },
                grade: { include: { selections: { where: { centerId } } } },
                educationSystem: { include: { selections: { where: { centerId } } } },
              },
            },
          },
        }),

      countPending: () =>
        prisma.reservation.count({
          where: scopedWhere(centerId, { status: PENDING_RESERVATION, classGroup: { active: true } }),
        }),

      /** `listPendingForTeacher`'s rows, counted — the same `where` (F7). */
      countPendingForTeacher: (teacherId: string) =>
        prisma.reservation.count({
          where: scopedWhere(centerId, {
            status: PENDING_RESERVATION,
            classGroup: { teacherId, active: true },
          }),
        }),

      findById: (id: string) => scopedFindById(prisma.reservation, centerId, id),
    },

    /**
     * Single-session bookings (F6, `lib/db/session-bookings.ts` — the only
     * writer). Read-only here, like `reservations` above: the approvals
     * queues and the session page's "Booked" state.
     */
    sessionBookings: {
      /**
       * The branch's `/approvals` section: PENDING bookings whose session can
       * still be booked. One whose session has started reads as expired and is
       * left out — nothing is written for it (and it can no longer be
       * confirmed). `teacherId` narrows it to the classes that teacher
       * teaches (the teacher's own queue).
       */
      listPending: async (options: { teacherId?: string; now?: Date } = {}) => {
        const now = options.now ?? new Date();
        const rows = await prisma.sessionBooking.findMany({
          where: pendingBookingWhere(centerId, centreTimeZone(ctx.settings), options.teacherId, now),
          orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
          take: 500,
          select: {
            id: true,
            requestedAt: true,
            // SEC-72: the requester's name only — never a whole `User` row.
            student: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
            session: {
              select: {
                id: true,
                classGroupId: true,
                kind: true,
                status: true,
                closedAt: true,
                rescheduledToId: true,
                date: true,
                startTime: true,
                endTime: true,
                timezone: true,
                priceSnapshot: true,
                // Y16 — a one-time revision is named by its own title and catalog refs.
                title: true,
                subject: { include: { selections: { where: { centerId } } } },
                grade: { include: { selections: { where: { centerId } } } },
                educationSystem: { include: { selections: { where: { centerId } } } },
                classGroup: {
                  select: {
                    subject: { include: { selections: { where: { centerId } } } },
                    grade: { include: { selections: { where: { centerId } } } },
                    educationSystem: { include: { selections: { where: { centerId } } } },
                  },
                },
              },
            },
          },
        });
        return rows.filter((row) => isBookableNow(row.session, now));
      },

      /**
       * `listPending`'s rows, counted (F7). "Still bookable" depends on each
       * session's own timezone, which SQL cannot express, so this reads the
       * same rows with only the six columns `isBookableNow` needs and filters
       * them the same way — the number is the queue's length by construction,
       * not by a second rule that could drift from it.
       */
      countPending: async (options: { teacherId?: string; now?: Date } = {}) => {
        const now = options.now ?? new Date();
        const rows = await prisma.sessionBooking.findMany({
          where: pendingBookingWhere(centerId, centreTimeZone(ctx.settings), options.teacherId, now),
          orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
          take: 500,
          select: { session: { select: BOOKABLE_NOW_SELECT } },
        });
        return rows.filter((row) => isBookableNow(row.session, now)).length;
      },

      /** A session's CONFIRMED bookings — the desk's "Booked" and "not arrived". */
      listConfirmedForSession: (sessionId: string) =>
        prisma.sessionBooking.findMany({
          where: scopedWhere(centerId, { sessionId, status: CONFIRMED_BOOKING }),
          orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
          select: { id: true, studentId: true, sessionAttendeeId: true, createdByStaffId: true },
        }),
    },
  };
}

export type ScopedDb = ReturnType<typeof buildScoped>;
