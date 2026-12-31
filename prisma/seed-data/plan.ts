/**
 * The demo's blueprint (P1): who exists, where, and what each centre teaches.
 * Pure data — no database, no clock — so the seed, `seed:verify` and
 * `docs/dev-accounts.md` all read one description. Everything is fictional.
 *
 * Every sign-in address is `@<SEED_EMAIL_DOMAIN>` (default `example.com`,
 * RFC 2606 — never a real mailbox; `./domain.ts`) and every account's password
 * is `SEED_PASSWORD`.
 */
import type { SessionBookingMode, ShareType } from "@prisma/client";
import type { SystemKey } from "./catalog.ts";
import { DEMO_ACCOUNTS } from "./demo/plan.ts";
import { mail } from "./domain.ts";

export type Locale = "ar" | "en";

export type PersonDef = {
  /** Stable key — the idempotency anchor for phones and lookups. */
  key: string;
  first: string;
  last: string;
  /** Present only for an account that can sign in. */
  email?: string;
  locale?: Locale;
};

export type StaffRole = "OWNER" | "MANAGER" | "RECEPTIONIST" | "ACCOUNTANT";

export type StaffDef = PersonDef & {
  role: StaffRole;
  /**
   * Y2 (D-Y02): a former member — created, then deactivated through the real
   * writer (`setStaffMembershipActive`), so Users & roles offers Remove.
   */
  deactivated?: true;
};

export type TermKey = "T1" | "T2" | "FULL";

export type ClassDef = {
  key: string;
  system: SystemKey;
  /** English grade name within the system, e.g. "Grade 11". */
  grade: string;
  /** English subject name, e.g. "Mathematics". */
  subject: string;
  teacher: string;
  /** Index into the branch's `rooms`. */
  room: number;
  /** Extra rooms combined with `room` (each must be a declared link). */
  extraRooms?: number[];
  /** 0 = Sunday … 6 = Saturday (Friday is the weekend: never used). */
  day: number;
  start: string;
  end: string;
  /** Piastres per session. */
  price: number;
  share: { type: ShareType; value: number };
  term: TermKey;
  requiresConfirmation?: boolean;
  acceptsNewStudents?: boolean;
  /** F6 single-session booking (U3 seeds three bookable classes); OFF when omitted. */
  sessionBookingMode?: SessionBookingMode;
  /** Y6 — "Allow more students than the room holds", with this maximum (0 = no limit). */
  overCapacity?: { maxStudents: number };
  /** Deactivated at the end of the seed, after its history exists. */
  deactivate?: boolean;
};

export type StudentSpecial = {
  key: string;
  first: string;
  last: string;
  system: SystemKey;
  grade: string;
  /** Present for a student who can sign in. */
  email?: string;
  /** Parent account this child belongs to (its phone is the child's parent phone). */
  parent?: "family" | "nokhba";
  locale?: Locale;
};

export type StudentMix = { system: SystemKey; grade: string; count: number };

export type BranchKey = "downtown" | "nasrcity" | "nokhba" | "onboarding" | "suspended";

export type BranchDef = {
  key: BranchKey;
  orgKey: string;
  slug: string;
  name: string;
  themeColor: string;
  lifecycle: "ACTIVE" | "ONBOARDING" | "SUSPENDED";
  /** Catalog systems this centre picks — with the twelve grades and every subject (AA4). */
  systems: SystemKey[];
  /**
   * AA4 (T20): this branch's own default cut for a system — a percent, or
   * piastres for FIXED. A system not named starts from the catalog's amount.
   */
  cuts?: Partial<Record<SystemKey, { type: "FIXED" | "PERCENTAGE"; value: number }>>;
  /** AA4 (T11): where it limits a subject ("Where we teach it"), through the real writer. */
  scopes?: { subject: string; grades?: string[]; systems?: SystemKey[] }[];
  /** U6: the centre window; the teacher window is seeded as min(this, 30). */
  centerDataVisibilityDays: number;
  staff: StaffDef[];
  /** Teacher keys (see TEACHERS) with a membership at this branch. */
  teachers: string[];
  /** BUG3: a teacher's default subject at this branch (teacher key → subject). */
  defaultSubjects?: Record<string, string>;
  rooms: { name: string; capacity: number }[];
  roomLinks: [number, number][];
  /** One extra payment method beyond Cash / InstaPay / Vodafone Cash. */
  customMethod?: string;
  classes: ClassDef[];
  specials: StudentSpecial[];
  mix: StudentMix[];
  /** Subject renames this centre made for itself (bilingual, either language). */
  renames?: {
    system: SystemKey;
    grade: string;
    subject: string;
    ar?: string;
    en?: string;
  }[];
};

export const OWNER_ORG_NAME = "Center 60";
export const NOKHBA_ORG_NAME = "Al Nokhba Academy";

export const PLATFORM_ADMIN: PersonDef = {
  key: "admin",
  first: "Sherine",
  last: "Abdelhamid",
  email: mail("admin"),
  locale: "en",
};

// ── Teachers (global people; a membership per centre) ──────────────────────

export const TEACHERS: Record<string, PersonDef> = {
  // Teaches at BOTH Center 60 branches — two memberships, one User.
  hesham: { key: "hesham", first: "Hesham", last: "Mansour", email: mail("teacher.shared"), locale: "en" },
  mona: { key: "mona", first: "Mona", last: "El-Sayed", email: mail("teacher.downtown"), locale: "en" },
  karim: { key: "karim", first: "Karim", last: "Fathy" },
  yasser: { key: "yasser", first: "Yasser", last: "Abdelrahman" },
  dina: { key: "dina", first: "Dina", last: "Samir" },
  tamer: { key: "tamer", first: "Tamer", last: "Nabil" },
  salma: { key: "salma", first: "Salma", last: "Reda", email: mail("teacher.nasrcity"), locale: "en" },
  // Teaches at Nasr City (Center 60) AND at Al Nokhba Academy — a different organization.
  mahmoud: { key: "mahmoud", first: "Mahmoud", last: "Gaber", email: mail("teacher.crossorg"), locale: "en" },
  rania: { key: "rania", first: "Rania", last: "Adel" },
  omar: { key: "omar", first: "Omar", last: "Talaat" },
  nourhan: { key: "nourhan", first: "Nourhan", last: "Wagdy" },
  sameh: { key: "sameh", first: "Sameh", last: "Farouk" },
  heba: { key: "heba", first: "Heba", last: "Zaki" },
};

/** A teacher with no centre yet — requests to teach from the centre directory. */
export const ZERO_CENTRE_TEACHER: PersonDef = {
  key: "walid",
  first: "Walid",
  last: "Ashour",
  email: mail("teacher.new"),
  locale: "en",
};

// ── Parents ────────────────────────────────────────────────────────────────

/**
 * The two waiting parent codes the demo ships with (F3) — dev-only, printed
 * by the seed and listed in docs/dev-accounts.md so a tester can link a parent
 * by hand. Stored hashed like any other; only these plaintexts are fixed.
 */
export const DEV_FAMILY_CODES = {
  /** Farida (student.both) invited a second parent — a STUDENT_INVITE. */
  studentInvite: "SEEDPRNT",
  /** Downtown printed a code for Mazen, who has no login — a CENTER_CODE. */
  branchCode: "SEEDBRCH",
} as const;

export const PARENTS = {
  /** 2 linked children (one per Center 60 branch); a third (Mazen) has a waiting branch code. */
  family: { key: "parent-family", first: "Hanan", last: "Kamel", email: mail("parent.family"), locale: "en" as Locale },
  /** One child, Farida, who studies at Al Nokhba and Center 60 Downtown — both show (F3). */
  nokhba: { key: "parent-nokhba", first: "Ashraf", last: "Salah", email: mail("parent.nokhba"), locale: "en" as Locale },
};

/** A student with no centre: reserves a seat from Discover (pending). */
export const DISCOVER_STUDENT: PersonDef = {
  key: "discover",
  first: "Omar",
  last: "Metwally",
  email: mail("student.new"),
  locale: "en",
};

// ── Branches ───────────────────────────────────────────────────────────────

const DOWNTOWN: BranchDef = {
  key: "downtown",
  orgKey: "center60",
  slug: "center-60-downtown",
  name: "Center 60 — Downtown",
  themeColor: "#2563EB",
  lifecycle: "ACTIVE",
  systems: ["EG", "US", "IG"],
  // AA4: the branch's own cut for IGCSE. The other two fall back to the platform's.
  cuts: { IG: { type: "PERCENTAGE", value: 20 } },
  centerDataVisibilityDays: 30,
  customMethod: "Bank transfer",
  staff: [
    { key: "owner-c60", role: "OWNER", first: "Tarek", last: "Hegazy", email: mail("owner.center60"), locale: "en" },
    { key: "mgr-dt", role: "MANAGER", first: "Hala", last: "Mostafa", email: mail("manager.downtown"), locale: "en" },
    { key: "rec-dt", role: "RECEPTIONIST", first: "Mina", last: "Gerges", email: mail("receptionist.downtown"), locale: "en" },
    { key: "acc-dt", role: "ACCOUNTANT", first: "Ehab", last: "Lotfy", email: mail("accountant.downtown"), locale: "en" },
    // Y2 (D-Y02): a former receptionist, deactivated — the one to try Remove on.
    {
      key: "rec-dt-former",
      role: "RECEPTIONIST",
      first: "Sameh",
      last: "Adly",
      email: mail("receptionist.former"),
      locale: "en",
      deactivated: true,
    },
  ],
  teachers: ["hesham", "mona", "karim", "yasser", "dina", "tamer"],
  // BUG3: chosen first on Mona's new classes and sessions here.
  defaultSubjects: { mona: "Arabic" },
  rooms: [
    { name: "Room 1", capacity: 18 },
    { name: "Room 2", capacity: 18 },
    { name: "Lab", capacity: 12 },
    { name: "Hall A", capacity: 25 },
    { name: "Hall B", capacity: 25 },
    // Y6 (D-Y06): the over-capacity class's room — it holds 20, the class takes 30.
    { name: "Studio", capacity: 20 },
  ],
  roomLinks: [
    [0, 1],
    [3, 4],
  ],
  classes: [
    // On the combined Hall A + Hall B (50 seats).
    { key: "dt-math-s2", system: "EG", grade: "Grade 11", subject: "Mathematics", teacher: "hesham", room: 3, extraRooms: [4], day: 6, start: "16:00", end: "18:00", price: 15_000, share: { type: "PERCENTAGE", value: 15 }, term: "FULL" },
    { key: "dt-math-p3", system: "EG", grade: "Grade 9", subject: "Mathematics", teacher: "hesham", room: 0, day: 1, start: "15:00", end: "16:30", price: 12_000, share: { type: "FIXED", value: 3_000 }, term: "T1" },
    // Asks the centre to confirm every request.
    { key: "dt-arabic-s3", system: "EG", grade: "Grade 12", subject: "Arabic", teacher: "mona", room: 1, day: 0, start: "17:00", end: "19:00", price: 16_000, share: { type: "PERCENTAGE", value: 20 }, term: "FULL", requiresConfirmation: true },
    { key: "dt-arabic-p6", system: "EG", grade: "Grade 6", subject: "Arabic", teacher: "mona", room: 0, day: 2, start: "14:00", end: "15:30", price: 9_000, share: { type: "PERCENTAGE", value: 15 }, term: "T1" },
    // U3 — the two bookable Downtown classes (single-session attendance, F6):
    // both INSTANT (only the seats limit them — BUG2 removed the booking cap).
    { key: "dt-english-p6", system: "EG", grade: "Grade 6", subject: "English", teacher: "karim", room: 1, day: 3, start: "16:00", end: "17:30", price: 10_000, share: { type: "FIXED", value: 3_000 }, term: "FULL", sessionBookingMode: "INSTANT" },
    { key: "dt-english-us10", system: "US", grade: "Grade 10", subject: "English", teacher: "karim", room: 0, day: 4, start: "17:00", end: "19:00", price: 20_000, share: { type: "FIXED", value: 4_000 }, term: "FULL", sessionBookingMode: "INSTANT" },
    { key: "dt-physics-s3", system: "EG", grade: "Grade 12", subject: "Physics", teacher: "yasser", room: 2, day: 6, start: "18:30", end: "20:30", price: 18_000, share: { type: "PERCENTAGE", value: 15 }, term: "FULL" },
    // Full: takes no new students.
    { key: "dt-physics-ig10", system: "IG", grade: "Grade 10", subject: "Physics", teacher: "yasser", room: 1, day: 1, start: "18:00", end: "19:30", price: 25_000, share: { type: "FIXED", value: 5_000 }, term: "FULL", acceptsNewStudents: false },
    // Deactivated at the end of the seed — its history stays.
    { key: "dt-chem-s2", system: "EG", grade: "Grade 11", subject: "Chemistry", teacher: "dina", room: 3, day: 2, start: "17:00", end: "19:00", price: 15_000, share: { type: "PERCENTAGE", value: 15 }, term: "FULL", deactivate: true },
    // Y6 (D-Y06): accepts more students than its room holds (Studio, 20) — up to 30;
    // every Grade 10 student joins it, 22 of them.
    { key: "dt-arabic-s1", system: "EG", grade: "Grade 10", subject: "Arabic", teacher: "mona", room: 5, day: 6, start: "13:00", end: "14:30", price: 11_000, share: { type: "PERCENTAGE", value: 15 }, term: "FULL", overCapacity: { maxStudents: 30 } },
    // Next term's intake: no sessions yet.
    { key: "dt-cs-p2", system: "EG", grade: "Grade 8", subject: "Computer Science", teacher: "tamer", room: 2, day: 3, start: "14:00", end: "15:30", price: 8_000, share: { type: "PERCENTAGE", value: 10 }, term: "T2" },
  ],
  specials: [
    { key: "dt-youssef", first: "Youssef", last: "Hassan", system: "EG", grade: "Grade 11", email: mail("student.downtown"), locale: "en" },
    { key: "dt-yara", first: "Yara", last: "Kamel", system: "EG", grade: "Grade 6", parent: "family" },
    { key: "dt-mazen", first: "Mazen", last: "Kamel", system: "EG", grade: "Grade 10", parent: "family" },
    { key: "dt-farida", first: "Farida", last: "Salah", system: "EG", grade: "Grade 11", email: mail("student.both"), parent: "nokhba", locale: "en" },
  ],
  mix: [
    { system: "EG", grade: "Grade 11", count: 8 },
    { system: "EG", grade: "Grade 9", count: 6 },
    { system: "EG", grade: "Grade 12", count: 7 },
    { system: "EG", grade: "Grade 6", count: 8 },
    { system: "US", grade: "Grade 10", count: 5 },
    { system: "IG", grade: "Grade 10", count: 4 },
    { system: "EG", grade: "Grade 8", count: 4 },
    { system: "EG", grade: "Grade 4", count: 1 },
    { system: "EG", grade: "Grade 7", count: 1 },
    // Y6: 21 here + Mazen = 22 in dt-arabic-s1, more than its Studio holds (20).
    { system: "EG", grade: "Grade 10", count: 21 },
  ],
  renames: [
    { system: "EG", grade: "Grade 11", subject: "Mathematics", ar: "الرياضيات البحتة", en: "Pure Mathematics" },
    { system: "EG", grade: "Grade 12", subject: "Physics", ar: "الفيزياء (مستوى متقدم)" },
  ],
};

const NASR_CITY: BranchDef = {
  key: "nasrcity",
  orgKey: "center60",
  slug: "center-60-nasr-city",
  name: "Center 60 — Nasr City",
  themeColor: "#0D9488",
  lifecycle: "ACTIVE",
  systems: ["EG", "US", "IG"],
  centerDataVisibilityDays: 60,
  staff: [
    { key: "mgr-nc", role: "MANAGER", first: "Wael", last: "Shaker", email: mail("manager.nasrcity"), locale: "en" },
    { key: "rec-nc", role: "RECEPTIONIST", first: "Noha", last: "Fouad", email: mail("receptionist.nasrcity"), locale: "en" },
    { key: "acc-nc", role: "ACCOUNTANT", first: "Samar", last: "Khalil", email: mail("accountant.nasrcity"), locale: "en" },
  ],
  teachers: ["hesham", "salma", "mahmoud", "rania", "omar", "nourhan"],
  rooms: [
    { name: "Room A", capacity: 20 },
    { name: "Room B", capacity: 20 },
    { name: "Room C", capacity: 14 },
    { name: "Studio 1", capacity: 30 },
    { name: "Studio 2", capacity: 30 },
  ],
  roomLinks: [
    [0, 1],
    [3, 4],
  ],
  classes: [
    // Combined Studio 1 + Studio 2 (60 seats).
    // U3 — the bookable Nasr City class: each booking waits for approval (F6).
    { key: "nc-math-s3", system: "EG", grade: "Grade 12", subject: "Mathematics", teacher: "hesham", room: 3, extraRooms: [4], day: 0, start: "15:00", end: "17:00", price: 17_000, share: { type: "PERCENTAGE", value: 15 }, term: "FULL", sessionBookingMode: "APPROVAL" },
    { key: "nc-math-us11", system: "US", grade: "Grade 11", subject: "Mathematics", teacher: "hesham", room: 0, day: 3, start: "18:00", end: "19:30", price: 20_000, share: { type: "FIXED", value: 4_000 }, term: "FULL" },
    { key: "nc-english-ig10", system: "IG", grade: "Grade 10", subject: "English", teacher: "salma", room: 0, day: 6, start: "16:00", end: "17:30", price: 24_000, share: { type: "FIXED", value: 5_000 }, term: "FULL", acceptsNewStudents: false },
    { key: "nc-english-s2", system: "EG", grade: "Grade 11", subject: "English", teacher: "salma", room: 1, day: 2, start: "16:00", end: "17:30", price: 12_000, share: { type: "PERCENTAGE", value: 15 }, term: "T1" },
    { key: "nc-physics-s2", system: "EG", grade: "Grade 11", subject: "Physics", teacher: "mahmoud", room: 1, day: 1, start: "17:00", end: "19:00", price: 16_000, share: { type: "PERCENTAGE", value: 15 }, term: "FULL" },
    { key: "nc-physics-ig11", system: "IG", grade: "Grade 11", subject: "Physics", teacher: "mahmoud", room: 2, day: 4, start: "16:00", end: "18:00", price: 26_000, share: { type: "FIXED", value: 5_000 }, term: "FULL", requiresConfirmation: true },
    { key: "nc-arabic-p3", system: "EG", grade: "Grade 9", subject: "Arabic", teacher: "rania", room: 1, day: 6, start: "14:00", end: "15:30", price: 10_000, share: { type: "PERCENTAGE", value: 20 }, term: "T1" },
    { key: "nc-bio-s3", system: "EG", grade: "Grade 12", subject: "Biology", teacher: "omar", room: 3, day: 2, start: "18:00", end: "20:00", price: 17_000, share: { type: "PERCENTAGE", value: 15 }, term: "FULL" },
    { key: "nc-history-s3", system: "EG", grade: "Grade 12", subject: "History", teacher: "nourhan", room: 2, day: 3, start: "14:00", end: "15:30", price: 9_000, share: { type: "PERCENTAGE", value: 10 }, term: "FULL" },
    { key: "nc-geo-s2", system: "EG", grade: "Grade 11", subject: "Geography", teacher: "nourhan", room: 0, day: 4, start: "14:00", end: "15:30", price: 9_000, share: { type: "PERCENTAGE", value: 10 }, term: "FULL" },
  ],
  specials: [
    { key: "nc-mariam", first: "Mariam", last: "Ibrahim", system: "EG", grade: "Grade 12", email: mail("student.nasrcity"), locale: "en" },
    { key: "nc-ziad", first: "Ziad", last: "Kamel", system: "EG", grade: "Grade 9", parent: "family" },
  ],
  mix: [
    { system: "EG", grade: "Grade 12", count: 9 },
    { system: "US", grade: "Grade 11", count: 4 },
    { system: "IG", grade: "Grade 10", count: 5 },
    { system: "EG", grade: "Grade 11", count: 9 },
    { system: "IG", grade: "Grade 11", count: 5 },
    { system: "EG", grade: "Grade 9", count: 6 },
    { system: "EG", grade: "Grade 5", count: 2 },
    { system: "EG", grade: "Grade 4", count: 2 },
    { system: "EG", grade: "Grade 7", count: 2 },
    { system: "EG", grade: "Grade 10", count: 1 },
  ],
  renames: [{ system: "EG", grade: "Grade 11", subject: "Physics", en: "Physics (Advanced)" }],
};

const NOKHBA: BranchDef = {
  key: "nokhba",
  orgKey: "nokhba",
  slug: "al-nokhba-academy",
  name: "Al Nokhba Academy",
  themeColor: "#7C3AED",
  lifecycle: "ACTIVE",
  systems: ["EG", "IG"],
  // AA4: Arabic only for Egyptian National; everything else in every system.
  scopes: [{ subject: "Arabic", systems: ["EG"] }],
  centerDataVisibilityDays: 30,
  staff: [
    { key: "owner-nk", role: "OWNER", first: "Hisham", last: "Badawy", email: mail("owner.nokhba"), locale: "en" },
    { key: "rec-nk", role: "RECEPTIONIST", first: "Rasha", last: "Younes", email: mail("receptionist.nokhba"), locale: "en" },
  ],
  teachers: ["mahmoud", "sameh", "heba"],
  rooms: [
    { name: "Class 1", capacity: 16 },
    { name: "Class 2", capacity: 16 },
    { name: "Class 3", capacity: 24 },
  ],
  roomLinks: [[0, 1]],
  classes: [
    { key: "nk-physics-ig10", system: "IG", grade: "Grade 10", subject: "Physics", teacher: "mahmoud", room: 2, day: 0, start: "17:00", end: "19:00", price: 22_000, share: { type: "FIXED", value: 5_000 }, term: "FULL" },
    { key: "nk-math-s2", system: "EG", grade: "Grade 11", subject: "Mathematics", teacher: "sameh", room: 0, day: 1, start: "16:00", end: "18:00", price: 14_000, share: { type: "PERCENTAGE", value: 15 }, term: "FULL" },
    { key: "nk-english-s2", system: "EG", grade: "Grade 11", subject: "English", teacher: "heba", room: 1, day: 3, start: "16:00", end: "17:30", price: 11_000, share: { type: "PERCENTAGE", value: 20 }, term: "FULL" },
    { key: "nk-arabic-p6", system: "EG", grade: "Grade 6", subject: "Arabic", teacher: "heba", room: 1, day: 4, start: "15:00", end: "16:30", price: 8_000, share: { type: "PERCENTAGE", value: 15 }, term: "T1" },
  ],
  specials: [
    { key: "nk-farida", first: "Farida", last: "Salah", system: "EG", grade: "Grade 11", email: mail("student.both"), parent: "nokhba", locale: "en" },
  ],
  mix: [
    { system: "EG", grade: "Grade 11", count: 9 },
    { system: "IG", grade: "Grade 10", count: 5 },
    { system: "EG", grade: "Grade 6", count: 6 },
  ],
};

/** A centre still being set up — its one staff member can sign in. */
const ONBOARDING: BranchDef = {
  key: "onboarding",
  orgKey: "onboarding",
  slug: "al-amal-learning-hub",
  name: "Al Amal Learning Hub",
  themeColor: "#F59E0B",
  lifecycle: "ONBOARDING",
  systems: [],
  centerDataVisibilityDays: 30,
  staff: [
    { key: "owner-ob", role: "OWNER", first: "Mervat", last: "Salah", email: mail("owner.onboarding"), locale: "en" },
  ],
  teachers: [],
  rooms: [],
  roomLinks: [],
  classes: [],
  specials: [],
  mix: [],
};

/** A suspended centre — its one staff member must be refused at sign-in. */
const SUSPENDED: BranchDef = {
  key: "suspended",
  orgKey: "suspended",
  slug: "future-skills-academy",
  name: "Future Skills Academy",
  themeColor: "#DC2626",
  lifecycle: "SUSPENDED",
  systems: [],
  centerDataVisibilityDays: 30,
  staff: [
    { key: "owner-sp", role: "OWNER", first: "Kamal", last: "Osman", email: mail("owner.suspended"), locale: "en" },
  ],
  teachers: [],
  rooms: [],
  roomLinks: [],
  classes: [],
  specials: [],
  mix: [],
};

export const BRANCHES: BranchDef[] = [DOWNTOWN, NASR_CITY, NOKHBA, ONBOARDING, SUSPENDED];

/**
 * F1: `maxBranches` is the organization's branch limit. Center 60 has two
 * branches and room for a third, so an Owner's Add branch can be tried; every
 * other organization is at its limit of one.
 */
export const ORGANIZATIONS: Record<string, { name: string; nameEn: string; maxBranches: number }> = {
  center60: { name: OWNER_ORG_NAME, nameEn: OWNER_ORG_NAME, maxBranches: 3 },
  nokhba: { name: NOKHBA_ORG_NAME, nameEn: NOKHBA_ORG_NAME, maxBranches: 1 },
  onboarding: { name: "Al Amal Learning Hub", nameEn: "Al Amal Learning Hub", maxBranches: 1 },
  suspended: { name: "Future Skills Academy", nameEn: "Future Skills Academy", maxBranches: 1 },
};

// ── Premium, assistants and workspaces (X1 — the W6–W10 world) ─────────────

/**
 * The seven accounts that show W1–W10 (X1). Only `premium` and `expired` are
 * ever premium in the seed; teacher.downtown, teacher.shared and every other
 * seeded account never are (teacher.downtown stays the e2e premium target).
 */
export const W_PEOPLE = {
  /** Premium (about a year ahead): a TEACHER at Downtown and a PERSONAL workspace. */
  premium: { key: "w-premium", first: "Amira", last: "Soliman", email: mail("teacher.premium"), locale: "en" },
  /** Premium that has lapsed (granted on a backdated clock): a workspace, one student, one past session, one assistant link. */
  expired: { key: "w-expired", first: "Khaled", last: "Fawzy", email: mail("teacher.expired"), locale: "en" },
  /** teacher.premium's assistant on the FULL preset (and teacher.expired's, inert while that premium is lapsed). */
  assistantFull: { key: "w-assistant-full", first: "Laila", last: "Hamdy", email: mail("assistant.premium"), locale: "en" },
  /** teacher.premium's assistant, invited as CO_TEACHER and cut down to check-in + payments (reads "Custom"). */
  assistantCheckin: { key: "w-assistant-checkin", first: "Bassem", last: "Naguib", email: mail("assistant.checkin"), locale: "en" },
  /** A login with a User.phone, ACCEPTED into teacher.premium's workspace (no branch profile). */
  wsStudent: { key: "w-ws-student", first: "Seif", last: "Ragab", email: mail("student.workspace"), locale: "en" },
  /** A Downtown student whose User.phone matches a PENDING invitation from teacher.premium's workspace. */
  invited: { key: "w-invited", first: "Malak", last: "Ezzat", email: mail("student.invited"), locale: "en" },
  /** The one seeded multi-experience account (W5): a Downtown TEACHER, a Downtown student, and student.new's parent. */
  multi: { key: "w-multi", first: "Rami", last: "Wahba", email: mail("multi.experience"), locale: "en" },
} satisfies Record<string, PersonDef>;

/**
 * Two waiting dev-only codes (X1), printed in docs/dev-accounts.md like the F3
 * family codes. Stored only as their sha256 (the writers' own hash functions);
 * only these plaintexts are fixed. 12 symbols of the shared code alphabet.
 */
export const DEV_W_CODES = {
  /** teacher.premium's unredeemed assistant invite (CO_TEACHER preset). */
  assistantInvite: "SEEDASSTNVTE",
  /** The share code of one unlinked typed profile in teacher.premium's workspace. */
  shareCode: "SEEDSHREKEYS",
} as const;

/**
 * Y3 (D-Y03): one waiting OWNER invitation at Al Amal Learning Hub (ONBOARDING)
 * for an address with **no Auth account**, so registering from an invitation
 * can be tried. Its token is a fixed, **dev-only** value printed in
 * docs/dev-accounts.md like the codes above (the seed refuses production).
 * Not in `seedAccounts()`: nobody signs in as it until they register.
 */
export const DEV_Y_OWNER_INVITE = {
  branch: "onboarding" as BranchKey,
  email: mail("owner.invited"),
  token: "seed-owner-invite-al-amal-dev-only",
} as const;

/**
 * Y6 (D-Y06): the seeded holiday at Downtown — added through the real writer
 * (`addHoliday`) on the first day 4–13 days ahead that has only plain class
 * sessions, so it cancels and tags them (and Remove can offer to restore
 * them) without touching another fixture. The note finds it again on a re-run.
 */
export const DEV_Y_HOLIDAY = { branch: "downtown" as BranchKey, name: "Founders' Day (demo)", fromDays: 4, toDays: 13 } as const;

/** Y6 (D-Y06): the over-capacity class (its room holds 20, it takes 30). */
/**
 * Y8 (D-Y08): a Downtown student who shows the grade warning — the
 * lowest-numbered generated Grade 10 student, enrolled in Arabic ·
 * Grade 10 like every Grade 10 student, whose own account grade is set
 * (through the real writer) to Grade 11. Enrolling them in Physics ·
 * Grade 12 warns (both grades differ), and "Change their grade here" is
 * refused while Arabic · Grade 10 is active.
 */
export const DEV_Y_GRADE_WARNING = {
  branch: "downtown" as BranchKey,
  system: "EG",
  branchGrade: "Grade 10",
  accountGrade: "Grade 11",
  classKey: "dt-physics-s3",
  holdingClassKey: "dt-arabic-s1",
} as const;

/**
 * Z4 (D-Z04): a Downtown student who joined a running class two weeks into the
 * seeded history — the highest-numbered generated Grade 6 student, whose
 * English · Grade 6 enrolment (`activeSince` and `enrolledAt`) begins
 * `joinedAfterDays` after the history's first day. The class's sessions
 * before that day show nothing for them (no Absent, no check-in, not in the
 * expected count); the ones after do. Their other classes are unchanged.
 */
export const DEV_Z_LATE_JOINER = {
  branch: "downtown" as BranchKey,
  system: "EG",
  grade: "Grade 6",
  classKey: "dt-english-p6",
  joinedAfterDays: 14,
} as const;

export const DEV_Y_OVER_CAPACITY ={ branch: "downtown" as BranchKey, classKey: "dt-arabic-s1", room: "Studio", roomCapacity: 20, maxStudents: 30 } as const;

/**
 * Y17 (D-Y17): a Downtown class that clashes with student.downtown's own
 * schedule — English · Grade 11 (Karim, Room 1) at the same weekday and
 * time as Mathematics · Grade 11 (`dt-math-s2`, Saturdays 16:00–18:00),
 * which Youssef is enrolled in. Instant enrolment, open, and enrolled by no
 * one, so Enrol on Discover shows the clash warning. Created by the real
 * writer (`createClassWithSessions`) from tomorrow to the full-year term's
 * end; found again by its subject, grade and teacher, so a re-run adds nothing.
 */
/**
 * Y18 (D-Y18): the Egyptian National school year ends on 30 June — already past
 * at any seed time (the latest 30 June on or before today is the current year
 * end), so `student.downtown` (account grade Grade 11, still in running
 * Grade 11 classes) is owed the year-end prompt and its Move is refused with
 * those classes; `student.both` (Farida, Grade 11) chose Stay this year.
 * Both account grades are set through the student's own writer **before** the
 * year end is set, so neither counts as "set their grade themselves" (CHANGED).
 */
export const DEV_Y_YEAR_END = {
  system: "EG",
  month: 6,
  day: 30,
  prompted: { email: "student.downtown", grade: "Grade 11" },
  stayed: { email: "student.both", grade: "Grade 11" },
} as const;

export const DEV_Y_CLASH = {
  branch: "downtown" as BranchKey,
  system: "EG",
  grade: "Grade 11",
  subject: "English",
  teacher: "karim",
  room: 0,
  clashesWithClassKey: "dt-math-s2",
  day: 6,
  start: "16:00",
  end: "18:00",
  price: 14_000,
} as const;

/**
 * Y19 (D-Y19): an account a platform admin has banned — signing in shows only
 * "Your account is suspended" with this reason. A plain sign-up-style account
 * (no branch), with a staff-style phone so the admin's phone search finds it.
 * Banned through the real writer (`banUser`), by the seeded platform admin.
 */
export const BANNED_USER: PersonDef = {
  key: "banned",
  first: "Tamer",
  last: "Fathy",
  email: mail("user.banned"),
  locale: "en",
};

export const DEV_Y_BAN = {
  reason: "Dozens of fake session bookings across branches in one week. Contact KayEdu to discuss reinstating the account.",
} as const;

/**
 * Y21 (D-Y21): KayEdu billing. Every date is relative to the seed run's Cairo
 * today, so the statuses hold for a few days after a reseed:
 *  - **Center 60** — quarterly, started 3 months ago, two quarters paid (paid
 *    through about 3 months ahead → Paid up), plus a third recorded twice by
 *    mistake and voided (the history shows a void);
 *  - **Al Nokhba Academy** — monthly, started 2 months ago, paid through
 *    today + 3 → due in 4 days (Due soon; its Owner's bell says so);
 *  - **Al Amal Learning Hub** — monthly, started 2 months ago, nothing paid →
 *    Overdue (owner.onboarding's bell says so, and the admin's). Still
 *    ONBOARDING: billing never changes a lifecycle state.
 * teacher.premium's premium is one 12-month payment at the price in
 * `lib/plans.ts` (`recordPremiumPayment`, which grants premium through the W6
 * writer and makes it a yearly plan, BUG6). teacher.expired keeps its lapsed grant, no payment.
 * Amounts in piastres.
 */
export const DEV_Y_BILLING = {
  premiumMonths: 12,
  center60: { branch: "downtown", monthlyPrice: 400_000, cycle: "QUARTERLY", startMonthsAgo: 3, graceDays: 7 },
  nokhba: { branch: "nokhba", monthlyPrice: 150_000, cycle: "MONTHLY", startMonthsAgo: 2, graceDays: 7, paidThroughDaysAhead: 3 },
  alAmal: { branch: "onboarding", monthlyPrice: 100_000, cycle: "MONTHLY", startMonthsAgo: 2, graceDays: 7 },
  voidReason: "Recorded twice by mistake — the same transfer as the quarter before.",
  notes: "Pays by bank transfer in the first week of each quarter. Contact: the Owner.",
} as const;

/**
 * Y22 (D-Y22): two KayEdu announcements, published by the admin through the
 * real writer near the end of the seed (after every seeded account exists, so
 * each one reaches its audience — an announcement reaches only people who
 * signed up before it): one to **all owners** and one to **all students**,
 * each in both languages. And one internal note on **Al Nokhba Academy**
 * (KayEdu's own; the centre never sees it). Resumable: an announcement is
 * published only while none has its English title; the note only while the
 * organization has none with its text.
 */
export const DEV_Y_ANNOUNCEMENTS = [
  {
    audience: "OWNERS",
    titleEn: "New: your admin dashboard shows branch health",
    bodyEn: "KayEdu now watches each branch for quiet weeks and unfinished setup. If a branch needs help, we'll call you — no action needed.",
    titleAr: "جديد: متابعة حالة فروعك",
    bodyAr: "تتابع KayEdu الآن كل فرع لترى الأسابيع الهادئة والإعداد غير المكتمل. إن احتاج فرع إلى مساعدة سنتواصل معك — لا تحتاج إلى فعل شيء.",
  },
  {
    audience: "STUDENTS",
    titleEn: "Exam season: check your schedule",
    bodyEn: "Revision sessions are open for booking on Discover. Book early — seats are limited.",
    titleAr: "موسم الامتحانات: راجع جدولك",
    bodyAr: "حصص المراجعة متاحة للحجز في استكشف. احجز مبكرًا — الأماكن محدودة.",
  },
] as const;

export const DEV_Y_NOTE = {
  organization: "Al Nokhba Academy",
  body: "Asked about a second branch in March. Call the Owner before the next renewal.",
} as const;

/** Y3 (D-Y03): multi.experience's default view — the Teacher portal, so it can be seen and removed. */
export const MULTI_DEFAULT_EXPERIENCE = "teacher";


/**
 * teacher.premium's Downtown class — the FIXED-cut contrast (a branch class
 * may be FIXED; a workspace class never is, D-W24). Upcoming sessions and
 * assessments only: no history, no payments, so Downtown's analytics and
 * settlements are exactly what they were.
 */
export const PREMIUM_DOWNTOWN_CLASS = {
  system: "EG" as SystemKey,
  grade: "Grade 11",
  subject: "Physics",
  /** Index into Downtown's rooms: the Lab (12 seats). */
  room: 2,
  day: 4,
  start: "15:00",
  end: "16:30",
  price: 15_000,
  share: { type: "FIXED" as ShareType, value: 3_000 },
  /** New non-login Grade 11 students enrolled here only (plus student.downtown, student.invited, multi.experience). */
  newStudents: 8,
};

export type WorkspaceClassDef = {
  key: string;
  system: SystemKey;
  grade: string;
  subject: string;
  /** Piastres per session; the cut is always PERCENTAGE 0. */
  price: number;
  day: number;
  start: string;
  end: string;
};

/** A workspace student, typed by the teacher with a phone. */
export type WorkspaceStudentDef = {
  key: string;
  first: string;
  last: string;
  /** Which class of the workspace they are enrolled in. */
  classKey: string;
  /** "account": the phone is that seed account's User.phone (an invitation follows). "code": the dev share code. */
  kind: "placeholder" | "account" | "code";
  account?: keyof typeof W_PEOPLE;
};

export const PREMIUM_WORKSPACE = {
  name: "Premium Physics",
  /** The past this workspace has, in days (closed sessions with check-ins and payments). */
  historyDays: 45,
  classes: [
    { key: "ws-physics-s3", system: "EG", grade: "Grade 12", subject: "Physics", price: 20_000, day: 0, start: "19:00", end: "20:30" },
    { key: "ws-physics-s2", system: "EG", grade: "Grade 11", subject: "Physics", price: 15_000, day: 3, start: "19:00", end: "20:30" },
  ] satisfies WorkspaceClassDef[],
  students: [
    { key: "ws:01", first: "Youssef", last: "Mahran", classKey: "ws-physics-s3", kind: "placeholder" },
    { key: "ws:02", first: "Nour", last: "Elshamy", classKey: "ws-physics-s3", kind: "placeholder" },
    { key: "ws:03", first: "Karim", last: "Abdelaziz", classKey: "ws-physics-s3", kind: "placeholder" },
    { key: "ws:student", first: "Seif", last: "Ragab", classKey: "ws-physics-s3", kind: "account", account: "wsStudent" },
    { key: "ws:04", first: "Habiba", last: "Fekry", classKey: "ws-physics-s2", kind: "placeholder" },
    { key: "ws:05", first: "Omar", last: "Sherif", classKey: "ws-physics-s2", kind: "placeholder" },
    { key: "ws:06", first: "Jana", last: "Moussa", classKey: "ws-physics-s2", kind: "placeholder" },
    { key: "ws:invited", first: "Malak", last: "Ezzat", classKey: "ws-physics-s2", kind: "account", account: "invited" },
    { key: "ws:coded", first: "Hazem", last: "Lotfy", classKey: "ws-physics-s2", kind: "code" },
  ] satisfies WorkspaceStudentDef[],
};

/**
 * Z8 (D-Z08) — teacher.premium's own products in Premium Physics, through
 * the real workspace writers (`lib/db/workspace-workbooks.ts`): a workbook
 * of the Grade 12 class with 20 copies and two sales (one at a check-in on
 * a closed session two days back, one from its page), and a code-card
 * product with five cards and one sale. The cut is the workspace's forced 0.
 */
export const Z8_WORKSPACE_PRODUCTS = {
  workbook: { title: "Physics S3 revision booklet", price: 5_000, copies: 20, classKey: "ws-physics-s3" },
  /** The closed extra session the check-in sale was made at: two days back, 16:00–17:00. */
  checkInSession: { daysAgo: 2, start: "16:00", end: "17:00" },
  /** Who bought: at the check-in, from the page, the code. */
  buyers: { checkIn: "ws:01", page: "ws:02", code: "ws:student" },
  /** AA8 (T28): code cards, a quantity received at creation — no code text. */
  codes: { title: "Physics online sessions (access codes)", price: 8_000, quantity: 5 },
};

/**
 * Z13 (D-Z13): two people a branch registered who have never signed in — no
 * email, a fixed phone (docs/dev-accounts.md prints both). A sign-up with
 * either phone is asked "Is this you?" about that record (GO3, D-GO3-2). After
 * "That's me" the student lands in the student portal with their Downtown class
 * and history, the teacher in the teacher portal with their Nasr City record;
 * the branch is not told.
 */
export const DEV_Z_LINK_TARGETS = {
  student: { branch: "downtown" as BranchKey, key: "z13-student", first: "Salma", last: "Fathy", phone: "01000001301" },
  teacher: { branch: "nasrcity" as BranchKey, key: "z13-teacher", first: "Sherif", last: "Hamdy", phone: "01000001302" },
} as const;

/** teacher.expired's workspace: one class with one past session, one student. */
export const EXPIRED_WORKSPACE = {
  name: "Chemistry Circle",
  class: { key: "ws-chem-s3", system: "EG" as SystemKey, grade: "Grade 12", subject: "Chemistry", price: 12_000, start: "17:00", end: "18:30" },
  student: { key: "wsx:01", first: "Salma", last: "Abouzeid" },
  /** The backdated clock everything of this teacher was written on: this many days before the seed run. */
  clockDaysAgo: 50,
  /** The granted premium's last covered day, counted from that backdated clock. */
  premiumDays: 40,
};

// ── The fixed account list ─────────────────────────────────────────────────

export type SeedAccount = {
  email: string;
  first: string;
  last: string;
  locale: Locale;
  /** Human description for docs/dev-accounts.md. */
  role: string;
  centre: string;
};

/** Every address the seed owns in Supabase Auth, with what it is for. */
export function seedAccounts(): SeedAccount[] {
  const out: SeedAccount[] = [];
  const add = (person: PersonDef, role: string, centre: string) => {
    if (!person.email) return;
    out.push({
      email: person.email,
      first: person.first,
      last: person.last,
      locale: person.locale ?? "en",
      role,
      centre,
    });
  };

  add(PLATFORM_ADMIN, "Platform admin (Super Admin)", "— (whole platform)");
  for (const branch of BRANCHES) {
    for (const staff of branch.staff) {
      const label =
        staff.role === "OWNER" && branch.orgKey === "center60"
          ? "Owner (organization level — both branches)"
          : staff.deactivated
            ? `${staff.role[0] + staff.role.slice(1).toLowerCase()} (deactivated — try Remove on Users & roles)`
            : staff.role[0] + staff.role.slice(1).toLowerCase();
      add(staff, label, branch.name + (branch.lifecycle === "ACTIVE" ? "" : ` (${branch.lifecycle})`));
    }
  }
  const taught = (key: string) =>
    BRANCHES.filter((branch) => branch.teachers.includes(key)).map((branch) => branch.name);
  for (const teacher of Object.values(TEACHERS)) {
    add(teacher, "Teacher", taught(teacher.key).join(" + "));
  }
  add(ZERO_CENTRE_TEACHER, "Teacher (no centre yet — requests to teach)", "—");
  for (const branch of BRANCHES) {
    for (const special of branch.specials) {
      if (!special.email) continue;
      if (out.some((account) => account.email === special.email)) continue;
      const where = BRANCHES.filter((b) => b.specials.some((s) => s.email === special.email)).map((b) => b.name);
      out.push({
        email: special.email,
        first: special.first,
        last: special.last,
        locale: special.locale ?? "en",
        role: where.length > 1 ? "Student (studies at both organizations)" : "Student",
        centre: where.join(" + "),
      });
    }
  }
  add(DISCOVER_STUDENT, "Student (no centre — has a pending reservation)", "—");
  add(PARENTS.family, "Parent (2 linked children)", "Center 60 — Downtown + Nasr City");
  add(PARENTS.nokhba, "Parent (one child at two branches)", "Al Nokhba Academy + Center 60 — Downtown");
  // X1 — premium, assistants and workspaces (W6–W10).
  const ws = `workspace “${PREMIUM_WORKSPACE.name}”`;
  add(W_PEOPLE.premium, "Teacher, premium (Downtown class + a personal workspace)", `Center 60 — Downtown + ${ws}`);
  add(W_PEOPLE.expired, "Teacher, premium lapsed (workspace only, read-only)", `workspace “${EXPIRED_WORKSPACE.name}”`);
  add(W_PEOPLE.assistantFull, "Assistant of teacher.premium (Full)", "— (works at Downtown and in the workspace)");
  add(W_PEOPLE.assistantCheckin, "Assistant of teacher.premium (Custom: check-in + payments)", `— (works in the ${ws} only)`);
  add(W_PEOPLE.wsStudent, "Workspace student (linked by invitation)", ws);
  add(W_PEOPLE.invited, "Student (with a pending workspace invitation)", "Center 60 — Downtown");
  add(W_PEOPLE.multi, "Teacher + student + parent (the role switcher)", "Center 60 — Downtown (+ student.new's parent)");
  // Y19 (D-Y19).
  add(BANNED_USER, "Banned account (sign-in shows only “Your account is suspended”)", "—");
  // SEED — the center for showing (`demo/`).
  for (const account of Object.values(DEMO_ACCOUNTS)) add(account, account.role, account.where);
  return out;
}

/**
 * Z2 (D-Z02): the seed's placeholder images, so testers see pictures. Flat
 * initials and geometric art in `prisma/seed-data/media/` — never a photo of
 * anyone. Uploaded through the real upload path (`lib/db/storage.ts`, so
 * Cloudinary or Supabase, whichever `storage()` picks) only when storage is
 * configured and `MEDIA_UPLOADS_ENABLED=true`; each one is skipped when its
 * row already has a key (resumable). teacher.shared gets a photo at both
 * branches, which also gives Y16's chosen Downtown photo a picture.
 */
export const DEV_Z_MEDIA = {
  logos: [
    { branch: "downtown", file: "logo-downtown.png" },
    { branch: "nasrcity", file: "logo-nasrcity.png" },
  ],
  teacherPhotos: [
    { branch: "downtown", teacher: { key: "hesham" }, file: "teacher-hesham.png" },
    { branch: "nasrcity", teacher: { key: "hesham" }, file: "teacher-hesham.png" },
    { branch: "downtown", teacher: { key: "mona" }, file: "teacher-mona.png" },
    { branch: "downtown", teacher: { email: W_PEOPLE.premium.email }, file: "teacher-amira.png" },
  ],
  covers: [
    { branch: "downtown", classKey: "dt-math-s2", file: "cover-math.png" },
    { branch: "downtown", classKey: "dt-physics-s3", file: "cover-physics.png" },
  ],
  // AA9 (T7): no student photos — students have none any more.
} as const;
