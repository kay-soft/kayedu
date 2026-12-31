import type { Prisma } from "@prisma/client";

// Relative imports on purpose — `lib/db/reception.ts` (exercised by
// `npm run check:reception` outside Next) builds on this.
import { CATALOG_OVERRIDE_SELECT, catalogLabelWithSelection, type CatalogWithSelection } from "./catalog.ts";
import type { PrivateOf } from "./db/private-label.ts";
import { formatPhone } from "./phone.ts";

/**
 * **Who is this student, at a glance (AA9, T1 — D-AA9).** What the reception
 * desk shows for the student it found (by code, QR or search), and what the
 * student's page shows in its header: the grade and education system this
 * branch has on file (through the catalog resolver, this branch's own names),
 * this branch's phone for them (`lib/phone.ts`'s one display form), and
 * whether a KayEdu account is behind the record — **Linked** when the
 * profile's `User` has a login (`authId`), **Not linked** when the branch made
 * the record and nobody ever signed up as them. Nothing about the account
 * itself (its email, phone or name) is read.
 *
 * Replaces the desk's student photo (T7): students have no photo any more.
 */
export type StudentFacts = {
  grade: string | null;
  system: string | null;
  /** This branch's record, already in the display form — render LTR. Null for the teacher's view (D-AA9-2). */
  phone: string | null;
  linked: boolean;
  /**
   * ADD6 (D-ADD6-4): the names of the teachers whose **private student** this is
   * (`lib/db/private-label.ts`), so the line says whose they are and who contacts
   * them where a phone would be. Left out for an ordinary student.
   */
  privateOf?: string[];
};

/**
 * The Students list's Contact (BUG3, note 11): the **student's** phone, else
 * their email. A parent's phone is shown only when there is neither, and in its
 * own field, so the list labels it as the parent's. All in the display form.
 */
export function studentContact(row: { phone: string | null; email: string | null; parentPhone: string | null }): {
  contact: string | null;
  parentContact: string | null;
} {
  const contact = formatPhone(row.phone) || row.email || null;
  return { contact, parentContact: contact ? null : formatPhone(row.parentPhone) || null };
}

/** The relations a row needs for its facts — the grade and system with this branch's own names. */
export function studentFactsInclude(centerId: string) {
  const catalog = {
    select: {
      nameAr: true,
      nameEn: true,
      selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 },
    },
  } as const;
  return {
    user: true,
    grade: catalog,
    educationSystem: catalog,
  } satisfies Prisma.StudentProfileInclude;
}

export function studentFacts(
  locale: string,
  row: {
    phone: string | null;
    grade?: CatalogWithSelection | null;
    educationSystem?: CatalogWithSelection | null;
    user: { authId: string | null };
  },
  options: { withPhone?: boolean; privateOf?: PrivateOf } = {},
): StudentFacts {
  const withPhone = options.withPhone ?? true;
  return {
    grade: catalogLabelWithSelection(locale, row.grade ?? null),
    system: catalogLabelWithSelection(locale, row.educationSystem ?? null),
    phone: withPhone && row.phone ? formatPhone(row.phone) : null,
    linked: row.user.authId !== null,
    ...(options.privateOf ? { privateOf: options.privateOf.teachers } : {}),
  };
}
