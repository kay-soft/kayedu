import type { CatalogEntryKind, ChangeRequestType, Prisma, PrismaClient } from "@prisma/client";

import {
  auditFacts,
  auditRefs,
  describeAudit,
  type AuditDescription,
  type AuditName,
  type AuditRef,
  type AuditRefKind,
} from "../audit-sentence.ts";
import { auditWord, auditWords, type AuditTranslator } from "../audit-words.ts";
import { branchName, orgName } from "../branch-name.ts";
import { CATALOG_OVERRIDE_SELECT, catalogLabelWithSelection } from "../catalog.ts";
import { expenseCategoryLabel } from "../expense-category.ts";
import { FAST_NAME_SELECT } from "../fast-name.ts";
import { formatDay, formatMoney, formatTime } from "../format.ts";
import { namedToBranch, onceIsPrivate } from "./family-access.ts";
import { displayName, localDisplayName, PERSON_NAME_SELECT, type PersonNameFields } from "../person-name.ts";
import { ROUTES } from "../routes.ts";
import { sessionDisplayName, sessionLabelSelect, classDisplayName, type ClassLabelSource, type SessionLabelSource } from "../session-label.ts";
import { readClassRequest, readSessionRequest, scheduleRequestTarget } from "../teacher-requests.ts";

/**
 * **The names behind an audit page (BUG4, note 24, D-BUG4-12).** An audit row
 * holds ids and amounts only (D-20); this looks its ids up while the page is
 * read, one query for each kind of record on the page, and says where each one
 * opens. Nothing here is written back.
 *
 * - **At a branch** (`centerId` set) every read is that branch's, and a person
 *   reads by the name this branch keeps for them. An id of another branch finds
 *   nothing, so it can only read "a deleted …". The link is left out when the
 *   reader may not open that page.
 * - **On KayEdu's pages** (`centerId` null) rows come from every branch, so the
 *   reads are not scoped — both pages stand behind `requirePlatformAdmin()` —
 *   and a link opens KayEdu's own page of the person, branch or center.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type AuditNamesScope = {
  centerId: string | null;
  locale: string;
  timeZone: string;
  /** A branch's reader: whether they may open the page behind an action. KayEdu's: always. */
  can: (permission: AuditLinkPermission) => boolean;
};

/** What the page behind each link asks for (the pages check it again themselves), and whether the split of a payment is shown. */
export type AuditLinkPermission =
  | "approvals.manage"
  | "center.profit.view"
  | "center.settings.edit"
  | "class.manage"
  | "expense.manage"
  | "session.view"
  | "settlement.manage"
  | "staff.invite"
  | "student.manage"
  | "teacher.manage"
  | "workbook.view";

/** The stored columns a sentence is made from. */
export type AuditRowFacts = { id: string; action: string; entityType: string; entityId: string; before: unknown; after: unknown };

/**
 * A page of rows in words, by row id. Read in two passes: the first asks every
 * row which records it names, the second writes the sentences with those names.
 * `t` translates the whole catalogue.
 */
export async function describeAuditRows(
  db: Db,
  rows: readonly AuditRowFacts[],
  scope: AuditNamesScope,
  t: AuditTranslator,
): Promise<Map<string, AuditDescription>> {
  const facts = rows.map((row) => ({ id: row.id, facts: auditFacts(row) }));
  const names = await loadAuditNames(db, facts.flatMap((row) => auditRefs(row.facts)), scope, (key) => auditWord(t, key));
  const words = auditWords({
    t,
    locale: scope.locale,
    timeZone: scope.timeZone,
    names,
    shares: scope.centerId === null || scope.can("center.profit.view"),
    limitsHref: scope.centerId === null ? ROUTES.adminLimits : null,
  });
  return new Map(facts.map((row) => [row.id, describeAudit(row.facts, words)]));
}

type Found = Map<string, AuditName>;

const NAMED = { select: PERSON_NAME_SELECT } as const;

export async function loadAuditNames(
  db: Db,
  refs: readonly AuditRef[],
  scope: AuditNamesScope,
  /** The words a name needs that are not names ("a new class"). */
  word: (key: string) => string,
): Promise<(ref: AuditRef) => AuditName | undefined> {
  const { centerId, locale } = scope;
  const wanted = new Map<AuditRefKind, Set<string>>();
  const want = (kind: AuditRefKind, id: string | null | undefined) => {
    if (id) wanted.set(kind, (wanted.get(kind) ?? new Set()).add(id));
  };
  for (const ref of refs) want(ref.kind, ref.id);

  const mine = centerId ? { centerId } : {};
  const open = (permission: AuditLinkPermission, href: string) => (centerId === null || !scope.can(permission) ? null : href);
  const kayedu = (href: string) => (centerId === null ? href : null);
  const account = (userId: string) => kayedu(ROUTES.adminUser(userId));
  const catalogHref = () => (centerId === null ? ROUTES.adminCatalog : open("center.settings.edit", ROUTES.centerSettingsCatalog));

  // A request names a class or a session, so it is read before them.
  const requests = await ids("request", (list) =>
    db.changeRequest.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, type: true, payload: true, requestedBy: true } }),
  );
  const requestTarget = new Map<string, { kind: "class" | "session" | "proposal"; id: string | null; parts: (string | null)[] }>();
  for (const row of requests) {
    want("teacher", row.requestedBy);
    const target = targetOf(row.type, row.payload);
    if (target.kind !== "proposal") want(target.kind, target.id);
    else {
      want("subject", target.subjectId);
      want("grade", target.gradeId);
      want("system", target.educationSystemId);
    }
    requestTarget.set(row.id, {
      kind: target.kind,
      id: target.kind === "proposal" ? null : target.id,
      parts: target.kind === "proposal" ? [target.title, target.subjectId, target.gradeId, target.educationSystemId] : [],
    });
  }

  const found = new Map<AuditRefKind, Found>();
  const put = (kind: AuditRefKind, id: string, name: AuditName) => {
    if (name.label) found.set(kind, (found.get(kind) ?? new Map()).set(id, name));
  };

  const catalog = { select: { nameAr: true, nameEn: true, selections: { where: { centerId: centerId ?? "" }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } };
  const student = { select: { id: true, userId: true, ...PERSON_NAME_SELECT, user: NAMED } } as const;
  type StudentRow = PersonNameFields & { id: string; userId: string; user: PersonNameFields };
  const studentName = (row: StudentRow): AuditName => ({
    label: localDisplayName(row, row.user, locale),
    href: open("student.manage", ROUTES.centerStudent(row.id)) ?? account(row.userId),
  });
  /** ADD8 (D-ADD8-4): a payment or an attendance row is a student's, or a fast name's — which opens nothing. */
  const whoIs = (row: { studentProfile: StudentRow | null; fastName: { name: string } | null }): AuditName =>
    row.studentProfile ? studentName(row.studentProfile) : { label: row.fastName?.name ?? "", href: null };
  const session = {
    select: { id: true, date: true, startTime: true, ...sessionLabelSelect(centerId ?? "") },
  } as const;
  type SessionRow = SessionLabelSource & { id: string; date: Date; startTime: string };
  const sessionName = (row: SessionRow): AuditName => ({
    label: `${sessionDisplayName(locale, row)}, ${formatDay(row.date, locale)}, ${formatTime(row.startTime, locale)}`,
    href: open("session.view", ROUTES.centerSession(row.id)),
  });

  /** The rows of one kind, or none without a query. */
  async function ids<T>(kind: AuditRefKind, read: (list: string[]) => Promise<T[]>): Promise<T[]> {
    const list = [...(wanted.get(kind) ?? [])];
    return list.length > 0 ? read(list) : [];
  }

  await Promise.all([
    ids("announcement", (list) =>
      db.platformAnnouncement.findMany({ where: { id: { in: list } }, select: { id: true, titleAr: true, titleEn: true } }),
    ).then((rows) => {
      for (const row of rows) {
        const label = (locale === "ar" ? row.titleAr || row.titleEn : row.titleEn || row.titleAr) ?? "";
        put("announcement", row.id, { label, href: kayedu(ROUTES.adminAnnouncements) });
      }
    }),
    ids("assessment", (list) => db.assessment.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, title: true } })).then((rows) => {
      for (const row of rows) put("assessment", row.id, { label: row.title, href: null });
    }),
    ids("assistant", (list) =>
      db.teacherAssistant.findMany({
        where: { id: { in: list }, ...(centerId ? { teacher: { memberships: { some: { centerId } } } } : {}) },
        select: { id: true, assistantUserId: true, assistant: NAMED, teacher: NAMED },
      }),
    ).then((rows) => {
      // D-W18: a branch reads the teacher, never the assistant's name.
      for (const row of rows) {
        put("assistant", row.id, {
          label: centerId ? word("anAssistant") : displayName(row.assistant, locale),
          href: account(row.assistantUserId),
          parts: { teacher: displayName(row.teacher, locale) },
        });
      }
    }),
    ids("attendee", (list) =>
      db.sessionAttendee.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, studentProfile: student, fastName: FAST_NAME_SELECT } }),
    ).then((rows) => {
      for (const row of rows) put("attendee", row.id, whoIs(row));
    }),
    ids("batch", (list) =>
      db.gradePromotionBatch.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, fromGrade: catalog, toGrade: catalog } }),
    ).then((rows) => {
      for (const row of rows) {
        const from = catalogLabelWithSelection(locale, row.fromGrade);
        const to = catalogLabelWithSelection(locale, row.toGrade);
        put("batch", row.id, { label: [from, to].filter(Boolean).join(locale === "ar" ? " ← " : " → "), href: null });
      }
    }),
    ids("branch", (list) =>
      db.center.findMany({
        // At a branch: only the branches of its own center.
        where: { id: { in: list }, ...(centerId ? { OR: [{ id: centerId }, { organization: { centers: { some: { id: centerId } } } }] } : {}) },
        select: { id: true, name: true, nameEn: true, kind: true },
      }),
    ).then((rows) => {
      for (const row of rows) put("branch", row.id, { label: branchName(row, locale), href: row.kind === "BRANCH" ? kayedu(ROUTES.adminCenter(row.id)) : null });
    }),
    ids("catalogRequest", (list) =>
      db.catalogRequest.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, nameEn: true, nameAr: true } }),
    ).then((rows) => {
      for (const row of rows) {
        put("catalogRequest", row.id, {
          label: locale === "ar" ? row.nameAr : row.nameEn,
          href: centerId === null ? ROUTES.adminCatalogRequests : open("center.settings.edit", ROUTES.centerCatalogRequests),
        });
      }
    }),
    ids("class", (list) =>
      db.classGroup.findMany({
        where: { ...mine, id: { in: list } },
        select: { id: true, subject: catalog, grade: catalog, educationSystem: catalog },
      }),
    ).then((rows: (ClassLabelSource & { id: string })[]) => {
      for (const row of rows) put("class", row.id, { label: classDisplayName(locale, row), href: open("class.manage", ROUTES.centerClass(row.id)) });
    }),
    ids("correction", (list) =>
      db.methodCorrection.findMany({
        where: { ...mine, id: { in: list } },
        select: { id: true, parts: { select: { side: true, methodLabelSnapshot: true, amount: true }, orderBy: { position: "asc" } } },
      }),
    ).then((rows) => {
      for (const row of rows) {
        const side = (which: "OLD" | "NEW") => {
          const parts = row.parts.filter((part) => part.side === which);
          return parts.length === 1
            ? parts[0].methodLabelSnapshot
            : parts.map((part) => `${part.methodLabelSnapshot} ${formatMoney(part.amount, locale)}`).join(" + ");
        };
        put("correction", row.id, { label: row.id, href: null, parts: { from: side("OLD"), to: side("NEW") } });
      }
    }),
    ids("expense", (list) =>
      db.expense.findMany({
        where: { ...mine, id: { in: list } },
        select: { id: true, date: true, category: { select: { name: true, nameEn: true, nameAr: true } } },
      }),
    ).then((rows) => {
      for (const row of rows) {
        put("expense", row.id, {
          label: row.category ? expenseCategoryLabel(row.category, locale) : word("noCategory"),
          href: open("expense.manage", ROUTES.centerExpenses),
          parts: { date: formatDay(row.date, locale) },
        });
      }
    }),
    ids("expenseCategory", (list) =>
      db.expenseCategory.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, name: true, nameEn: true, nameAr: true } }),
    ).then((rows) => {
      for (const row of rows) put("expenseCategory", row.id, { label: expenseCategoryLabel(row, locale), href: open("expense.manage", ROUTES.centerExpenses) });
    }),
    ids("familyLink", (list) =>
      db.familyLink.findMany({
        where: { id: { in: list }, ...(centerId ? { studentUser: { studentProfiles: { some: { centerId } } } } : {}) },
        select: {
          id: true,
          parentUserId: true,
          parentUser: NAMED,
          studentUser: { select: { ...PERSON_NAME_SELECT, id: true, studentProfiles: { where: { ...mine }, select: student.select, take: 1 } } },
        },
      }),
    ).then(async (rows) => {
      const once = centerId ? await onceIsPrivate(db, centerId, rows.flatMap((row) => row.studentUser.studentProfiles[0]?.id ?? [])) : null;
      for (const row of rows) {
        const record = row.studentUser.studentProfiles[0];
        const child = centerId && record ? studentName(record) : { label: displayName(row.studentUser, locale), href: account(row.studentUser.id) };
        // ADD6 (D-ADD6-3), ADD7 (D-ADD7-16): a parent the branch does not know by name is not named to it.
        const privately = record && once?.get(record.id);
        const parent = privately && !namedToBranch(privately, row.parentUserId) ? word("nameNotShown") : displayName(row.parentUser, locale);
        put("familyLink", row.id, { ...child, parts: { parent } });
      }
    }),
    ids("fastName", (list) =>
      db.sessionFastName.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, name: true } }),
    ).then((rows) => {
      for (const row of rows) put("fastName", row.id, { label: row.name, href: null });
    }),
    ids("holiday", (list) => db.holiday.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, date: true } })).then((rows) => {
      for (const row of rows) put("holiday", row.id, { label: formatDay(row.date, locale), href: open("center.settings.edit", ROUTES.centerSettingsHours) });
    }),
    ids("member", (list) =>
      db.membership.findMany({
        where: { ...mine, id: { in: list } },
        select: { id: true, userId: true, role: true, ...PERSON_NAME_SELECT, user: NAMED },
      }),
    ).then((rows) => {
      for (const row of rows) {
        put("member", row.id, {
          label: localDisplayName(row, row.user, locale),
          href:
            (row.role === "TEACHER"
              ? open("teacher.manage", ROUTES.centerTeacher(row.id))
              : open("staff.invite", ROUTES.centerStaff)) ?? account(row.userId),
          parts: { role: word(row.role) },
        });
      }
    }),
    ids("method", (list) =>
      db.centerPaymentMethod.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, name: true } }),
    ).then((rows) => {
      for (const row of rows) put("method", row.id, { label: row.name, href: open("center.settings.edit", ROUTES.centerSettingsPaymentMethods) });
    }),
    ids("organization", (list) =>
      db.organization.findMany({
        where: { id: { in: list }, ...(centerId ? { centers: { some: { id: centerId } } } : {}) },
        select: { id: true, name: true, nameEn: true },
      }),
    ).then((rows) => {
      for (const row of rows) put("organization", row.id, { label: orgName(row, locale), href: kayedu(ROUTES.adminOrganization(row.id)) });
    }),
    ids("payment", (list) =>
      db.payment.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, studentProfile: student, fastName: FAST_NAME_SELECT } }),
    ).then((rows) => {
      for (const row of rows) put("payment", row.id, whoIs(row));
    }),
    ids("pick", (list) =>
      db.centerCatalogSelection.findMany({
        where: { ...mine, id: { in: list } },
        select: { id: true, kind: true, ...CATALOG_OVERRIDE_SELECT, educationSystem: catalog, grade: catalog, subject: catalog },
      }),
    ).then((rows) => {
      for (const row of rows) {
        const entry = { EDUCATION_SYSTEM: row.educationSystem, GRADE: row.grade, SUBJECT: row.subject }[row.kind satisfies CatalogEntryKind];
        const own = { displayNameAr: row.displayNameAr, displayNameEn: row.displayNameEn };
        put("pick", row.id, { label: catalogLabelWithSelection(locale, entry ? { ...entry, selections: [own] } : null) ?? "", href: catalogHref() });
      }
    }),
    ...(
      [
        ["grade", (list: string[]) => db.catalogGrade.findMany({ where: { id: { in: list } }, select: { id: true, ...catalog.select } })],
        ["subject", (list: string[]) => db.catalogSubject.findMany({ where: { id: { in: list } }, select: { id: true, ...catalog.select } })],
        ["system", (list: string[]) => db.catalogEducationSystem.findMany({ where: { id: { in: list } }, select: { id: true, ...catalog.select } })],
      ] as const
    ).map(([kind, read]) =>
      ids(kind, read).then((rows) => {
        for (const row of rows) put(kind, row.id, { label: catalogLabelWithSelection(locale, row) ?? "", href: catalogHref() });
      }),
    ),
    ids("reservation", (list) =>
      db.reservation.findMany({
        where: { ...mine, id: { in: list } },
        select: {
          id: true,
          classGroupId: true,
          classGroup: { select: { subject: catalog, grade: catalog, educationSystem: catalog } },
          student: { select: { ...PERSON_NAME_SELECT, studentProfiles: { where: { ...mine }, select: PERSON_NAME_SELECT, take: 1 } } },
        },
      }),
    ).then((rows) => {
      for (const row of rows) {
        const local = centerId ? row.student.studentProfiles[0] : undefined;
        put("reservation", row.id, {
          label: classDisplayName(locale, row.classGroup),
          href: open("class.manage", ROUTES.centerClass(row.classGroupId)),
          parts: { student: localDisplayName(local, row.student, locale) },
        });
      }
    }),
    ids("booking", (list) =>
      db.sessionBooking.findMany({
        where: { ...mine, id: { in: list } },
        select: {
          id: true,
          student: { select: { ...PERSON_NAME_SELECT, id: true, studentProfiles: { where: { ...mine }, select: student.select, take: 1 } } },
        },
      }),
    ).then((rows) => {
      for (const row of rows) {
        const record = centerId ? row.student.studentProfiles[0] : undefined;
        put("booking", row.id, record ? studentName(record) : { label: displayName(row.student, locale), href: account(row.student.id) });
      }
    }),
    ids("room", (list) => db.room.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, name: true } })).then((rows) => {
      for (const row of rows) put("room", row.id, { label: row.name, href: open("center.settings.edit", ROUTES.centerSettingsRooms) });
    }),
    ids("session", (list) => db.session.findMany({ where: { ...mine, id: { in: list } }, select: session.select })).then((rows) => {
      for (const row of rows) put("session", row.id, sessionName(row));
    }),
    ids("settlement", (list) =>
      db.settlement.findMany({
        where: { ...mine, id: { in: list } },
        select: {
          id: true,
          sessionId: true,
          periodFrom: true,
          periodTo: true,
          session,
          teacher: { select: { ...PERSON_NAME_SELECT, memberships: { where: { ...mine, role: "TEACHER" }, select: PERSON_NAME_SELECT, take: 1 } } },
        },
      }),
    ).then((rows) => {
      for (const row of rows) {
        const local = centerId ? row.teacher.memberships[0] : undefined;
        put("settlement", row.id, {
          label: localDisplayName(local, row.teacher, locale),
          href: open("settlement.manage", row.sessionId ? ROUTES.centerSettlementSlip(row.sessionId) : ROUTES.centerSettlements),
          parts: {
            session: row.session ? sessionName(row.session).label : null,
            period: row.periodFrom && row.periodTo ? `${formatDay(row.periodFrom, locale)} – ${formatDay(row.periodTo, locale)}` : null,
          },
        });
      }
    }),
    ids("student", (list) => db.studentProfile.findMany({ where: { ...mine, id: { in: list } }, select: student.select })).then((rows) => {
      for (const row of rows) put("student", row.id, studentName(row));
    }),
    ids("term", (list) => db.centerTerm.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, name: true } })).then((rows) => {
      for (const row of rows) put("term", row.id, { label: row.name, href: open("center.settings.edit", ROUTES.centerSettingsTerms) });
    }),
    ids("workbook", (list) =>
      db.workbook.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, title: true, kind: true, deletedAt: true } }),
    ).then((rows) => {
      for (const row of rows) {
        put("workbook", row.id, {
          label: row.title,
          href: row.deletedAt ? null : open("workbook.view", row.kind === "CODE" ? ROUTES.centerCode(row.id) : ROUTES.centerWorkbook(row.id)),
        });
      }
    }),
    ids("workbookSale", (list) =>
      db.workbookSale.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, buyerName: true, studentProfile: student } }),
    ).then((rows) => {
      for (const row of rows) {
        put("workbookSale", row.id, row.studentProfile ? studentName(row.studentProfile) : { label: row.buyerName?.trim() || word("aBuyer"), href: null });
      }
    }),
    ids("workspaceInvitation", (list) =>
      db.workspaceInvitation.findMany({ where: { ...mine, id: { in: list } }, select: { id: true, studentProfile: student } }),
    ).then((rows) => {
      for (const row of rows) put("workspaceInvitation", row.id, studentName(row.studentProfile));
    }),
    people(),
  ]);

  // Written last: a request is named after the class, the session or the entries it asks for.
  for (const row of requests) {
    const target = requestTarget.get(row.id)!;
    const get = (kind: AuditRefKind, id: string | null) => (id ? found.get(kind)?.get(id)?.label : null);
    const [title, subjectId, gradeId, systemId] = target.parts;
    const about =
      target.kind === "proposal"
        ? [title, get("subject", subjectId), get("grade", gradeId), get("system", systemId)].filter(Boolean).join(" · ")
        : get(target.kind, target.id);
    put("request", row.id, {
      label: [word(`request_${row.type}`), about].filter(Boolean).join(": "),
      href: open("approvals.manage", ROUTES.centerApprovals),
      parts: { teacher: found.get("teacher")?.get(row.requestedBy)?.label },
    });
  }
  return ({ kind, id }) => found.get(kind)?.get(id);

  /** `person` and `teacher` are both an account's id: read once, named by the branch's own record of them. */
  async function people(): Promise<void> {
    const list = [...new Set([...(wanted.get("person") ?? []), ...(wanted.get("teacher") ?? [])])];
    if (list.length === 0) return;
    const users = await db.user.findMany({
      where: { id: { in: list } },
      select: {
        id: true,
        isPlatformAdmin: true,
        ...PERSON_NAME_SELECT,
        memberships: { where: { centerId: centerId ?? "" }, select: { id: true, role: true, ...PERSON_NAME_SELECT }, orderBy: { createdAt: "asc" } },
        studentProfiles: { where: { centerId: centerId ?? "" }, select: { id: true, ...PERSON_NAME_SELECT }, take: 1 },
      },
    });
    for (const user of users) {
      const teaches = user.memberships.find((row) => row.role === "TEACHER");
      const staff = user.memberships.find((row) => row.role !== "TEACHER");
      const profile = user.studentProfiles[0];
      const here = staff ?? teaches ?? profile;
      // Someone of KayEdu's with no place at this branch reads "KayEdu", never by name.
      const name: AuditName =
        centerId && user.isPlatformAdmin && !here
          ? { label: KAYEDU, href: null }
          : {
              label: localDisplayName(here, user, locale),
              href:
                (teaches
                  ? open("teacher.manage", ROUTES.centerTeacher(teaches.id))
                  : staff
                    ? open("staff.invite", ROUTES.centerStaff)
                    : profile
                      ? open("student.manage", ROUTES.centerStudent(profile.id))
                      : null) ?? account(user.id),
            };
      put("person", user.id, name);
      put("teacher", user.id, teaches ? { ...name, label: localDisplayName(teaches, user, locale) } : name);
    }
  }
}

/** The product's name, the same in every language. */
export const KAYEDU = "KayEdu";

type RequestTarget =
  | { kind: "class" | "session"; id: string | null }
  | { kind: "proposal"; title: string | null; subjectId: string | null; gradeId: string | null; educationSystemId: string | null };

function targetOf(type: ChangeRequestType, payload: unknown): RequestTarget {
  if (type === "NEW_CLASS") return { kind: "proposal", title: null, ...pick(readClassRequest(payload)) };
  // ADD6: a request to bring private students is about no class and no session.
  if (type === "BRING_STUDENTS") return { kind: "proposal", title: null, subjectId: null, gradeId: null, educationSystemId: null };
  if (type === "NEW_SESSION") {
    const details = readSessionRequest(payload);
    return details.classGroupId ? { kind: "class", id: details.classGroupId } : { kind: "proposal", title: details.title, ...pick(details) };
  }
  const target = scheduleRequestTarget(type, payload);
  return target.classGroupId ? { kind: "class", id: target.classGroupId } : { kind: "session", id: target.sessionId };
}

const pick = (row: { subjectId: string | null; gradeId: string | null; educationSystemId: string | null }) => ({
  subjectId: row.subjectId,
  gradeId: row.gradeId,
  educationSystemId: row.educationSystemId,
});
