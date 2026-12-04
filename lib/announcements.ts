import type { PlatformAnnouncementAudience } from "@prisma/client";

/**
 * **KayEdu announcements — the pure rules (Y22, D-Y22).** Who an announcement
 * is for, and which language a reader sees. No runtime imports, so the gates,
 * the data module and the client form all read the same rule.
 *
 * Audiences, against the reader's **live** relations (an active, not removed
 * membership or an active student profile at a branch that is onboarding,
 * active or in grace and not deleted — the Y19 account kinds, kept to what is
 * live today):
 *  - OWNERS — an OWNER membership at a branch;
 *  - STAFF — an OWNER, MANAGER, RECEPTIONIST or ACCOUNTANT membership at a branch;
 *  - TEACHERS — a TEACHER membership (a PERSONAL workspace counts, as Y19's kind);
 *  - STUDENTS — a student profile (a linked workspace profile counts);
 *  - PARENTS — an ACTIVE family link to a child;
 *  - EVERYONE — every account;
 *  - ORGANIZATION — a membership or a student profile at one of that
 *    organization's branches (parents are reached by PARENTS).
 * An announcement reaches a person only if it was published at or after they
 * signed up (`User.createdAt`).
 */

export const ANNOUNCEMENT_AUDIENCES = [
  "EVERYONE",
  "OWNERS",
  "STAFF",
  "TEACHERS",
  "STUDENTS",
  "PARENTS",
  "ORGANIZATION",
] as const satisfies readonly PlatformAnnouncementAudience[];

export const ANNOUNCEMENT_LIMITS = {
  titleMax: 120,
  bodyMax: 2000,
} as const;

/** Notes (Y22): KayEdu's internal text about an organization or a person. */
export const ADMIN_NOTE_MAX = 2000;

/** What the audience rule needs to know about a reader — resolved once per read. */
export type AnnouncementReader = {
  userId: string;
  createdAt: Date;
  owner: boolean;
  staff: boolean;
  teacher: boolean;
  student: boolean;
  parent: boolean;
  /** Organizations where the reader holds a membership or a student profile at a live branch. */
  organizationIds: readonly string[];
};

export type AnnouncementTarget = {
  audience: PlatformAnnouncementAudience;
  organizationId: string | null;
  publishedAt: Date;
};

/** Does this announcement reach this reader? The one rule — sync and re-check alike. */
export function announcementReaches(announcement: AnnouncementTarget, reader: AnnouncementReader): boolean {
  if (announcement.publishedAt.getTime() < reader.createdAt.getTime()) return false;
  switch (announcement.audience) {
    case "EVERYONE":
      return true;
    case "OWNERS":
      return reader.owner;
    case "STAFF":
      return reader.staff;
    case "TEACHERS":
      return reader.teacher;
    case "STUDENTS":
      return reader.student;
    case "PARENTS":
      return reader.parent;
    case "ORGANIZATION":
      return announcement.organizationId !== null && reader.organizationIds.includes(announcement.organizationId);
  }
}

export type AnnouncementText = {
  titleAr: string | null;
  titleEn: string | null;
  bodyAr: string | null;
  bodyEn: string | null;
};

/**
 * The language a reader sees: their own when the announcement has it,
 * otherwise the other one — always a title and its own body together.
 */
export function announcementTextFor(locale: string, row: AnnouncementText): { title: string; body: string; lang: "ar" | "en" } {
  const ar = row.titleAr !== null && row.bodyAr !== null ? { title: row.titleAr, body: row.bodyAr, lang: "ar" as const } : null;
  const en = row.titleEn !== null && row.bodyEn !== null ? { title: row.titleEn, body: row.bodyEn, lang: "en" as const } : null;
  const picked = locale === "ar" ? (ar ?? en) : (en ?? ar);
  return picked ?? { title: "", body: "", lang: locale === "ar" ? "ar" : "en" };
}

/** The rule the migration's CHECK holds: one language at least, each a title and a body together, within the limits. */
export function announcementTextError(row: AnnouncementText): "missingLanguage" | "incompleteLanguage" | "tooLong" | null {
  const blank = (value: string | null) => value === null || value.trim().length === 0;
  for (const [title, body] of [
    [row.titleAr, row.bodyAr],
    [row.titleEn, row.bodyEn],
  ] as const) {
    if (blank(title) !== blank(body)) return "incompleteLanguage";
    if (title && title.trim().length > ANNOUNCEMENT_LIMITS.titleMax) return "tooLong";
    if (body && body.trim().length > ANNOUNCEMENT_LIMITS.bodyMax) return "tooLong";
  }
  if (blank(row.titleAr) && blank(row.titleEn)) return "missingLanguage";
  return null;
}
