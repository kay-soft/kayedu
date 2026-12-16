import type { RequestContact } from "@/components/teacher/request-contact-fields";
import type { TenantContext } from "@/lib/auth/tenant";
import { catalogLabel } from "@/lib/catalog";
import { buildCatalogPicker, type CatalogPickerData } from "@/lib/catalog-picker";
import { listCatalogEducationSystems, listCatalogGrades, listCatalogSubjects } from "@/lib/db/catalog";
import { listCenterTerms } from "@/lib/db/terms";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { scopedWhere } from "@/lib/db/tenant-scope";
import { formatMoney } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { classDisplayName } from "@/lib/session-label";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { termOption, type TermOption } from "@/lib/term-options";
import { displayName } from "@/lib/person-name";

/**
 * What the teacher's request forms offer per branch (Y9, D-Y09). Every read
 * is one branch's own, run per branch and unioned in memory (CLAUDE.md rule
 * 1) — never a `where` across branches. A branch where the teacher is a member
 * offers its own catalog picks, terms, rooms and the teacher's classes; a
 * branch where they are not offers the active **global** catalog (the branch
 * decides at approval, as the M15 directory did) and its terms and rooms.
 */

const byLabel = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** The active global catalog: every system, grade and subject — the branch's limits apply when it decides. */
export async function globalRequestCatalog(locale: string): Promise<CatalogPickerData> {
  const [systems, subjects, grades] = await Promise.all([
    listCatalogEducationSystems(prisma),
    listCatalogSubjects(prisma),
    listCatalogGrades(prisma),
  ]);
  const pick = <T extends { nameAr: string; nameEn: string }>(row: T) => ({
    ...row,
    scopes: [],
    name: catalogLabel(locale, row),
    active: true,
    catalogActive: true,
  });
  return buildCatalogPicker(
    {
      systems: systems.map(pick).sort(byLabel),
      // Y7: grades keep their year order.
      grades: grades.map(pick),
      subjects: subjects.map(pick).sort(byLabel),
    },
    (name) => name,
  );
}

/** A member branch's own catalog picks (only entries still on offer are choosable). */
export async function branchRequestCatalog(ctx: TenantContext, inactiveLabel: string): Promise<CatalogPickerData> {
  const db = scoped(ctx);
  const [systems, subjects, grades] = await Promise.all([
    db.educationSystems.list(),
    db.subjects.list(),
    db.grades.list(),
  ]);
  return buildCatalogPicker({ systems, grades, subjects }, (name) => `${name} · ${inactiveLabel}`);
}

/** One branch's active terms and rooms — the period presets and the preferred-room list — and its today (AA5: no earlier day can be picked). */
export async function branchRequestExtras(
  centerId: string,
): Promise<{ terms: TermOption[]; rooms: { value: string; label: string }[]; todayIso: string }> {
  const [terms, rooms, settings] = await Promise.all([
    listCenterTerms(prisma, centerId, { activeOnly: true }),
    prisma.room.findMany({
      where: scopedWhere(centerId, { active: true }),
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } }),
  ]);
  const today = todayInTimezone(centreTimeZone(settings));
  return {
    terms: terms.map((term) => termOption(term, today)),
    rooms: rooms.map((room) => ({ value: room.id, label: room.name })),
    todayIso: dateKey(today),
  };
}

/** The teacher's own active classes at one branch (an extra-session request names one). */
export async function ownClassOptions(
  ctx: TenantContext,
  locale: string,
  noneLabel: string,
): Promise<{ value: string; label: string; price: string }[]> {
  const classes = await scoped(ctx).classGroups.list({ teacherId: ctx.user.id, active: true });
  return classes.map((classGroup) => ({
    value: classGroup.id,
    label: classDisplayName(locale, classGroup, noneLabel),
    // AA4 (T55): an extra session is at the class's own price — shown, never asked.
    price: formatMoney(classGroup.price, locale),
  }));
}

/** The signed-in account's own name, email and phone, for a request to a branch they don't teach at. */
export async function requestContactFor(userId: string, locale: string): Promise<RequestContact> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true, contactPhone: true, phone: true },
  });
  const phone = user?.contactPhone ?? user?.phone ?? null;
  return {
    name: user ? displayName(user, locale) : "",
    email: user?.email ?? null,
    phone: phone ? formatPhone(phone) : "",
  };
}
