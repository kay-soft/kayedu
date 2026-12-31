/**
 * **Bright Path Center** (SEED, D-SEED) — the center the founder shows and tests
 * with: two branches, Maadi and Heliopolis, three months of history, a full
 * schedule ahead and an example of every feature. What is in it is written here;
 * how it is written is in the files beside this one (`index.ts` is the door).
 *
 * It stands **beside** the older world of `plan.ts` (Center 60, Al Nokhba, the
 * workspaces), which tests count exactly: nothing here is in `BRANCHES`.
 *
 * Everybody is invented. **Their phones** are `0159 00x xxxx` (`demoPhone`): the
 * right shape for the app, in a series of 015 we know no operator to hand out, so
 * a tap on Contact or a WhatsApp link should reach nobody. Never open or call one.
 */
import type { ShareType } from "@prisma/client";

import type { SystemKey } from "../catalog.ts";
import { mail } from "../domain.ts";
import type { PersonDef, StaffRole } from "../plan.ts";

export const DEMO_ORG = { name: "مركز الطريق المشرق", nameEn: "Bright Path Center", maxBranches: 3 };

/** How far back the history goes, how far ahead the classes run, and the busy part. */
export const DEMO_HISTORY_DAYS = 90;
export const DEMO_AHEAD_DAYS = 84;

// ── Phones ──────────────────────────────────────────────────────────────────

/** One block of ten thousand numbers for each kind of person: a key's number never depends on who was made first. */
export const DEMO_PHONE_BLOCK = { staff: 0, student: 10_000, parent: 20_000, privateStudent: 30_000, privateParent: 40_000, extra: 50_000 } as const;
export type DemoPhoneBlock = keyof typeof DEMO_PHONE_BLOCK;
/** `0159 00x xxxx` in the stored form. */
export function demoPhone(block: DemoPhoneBlock, index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= 10_000) throw new Error(`demoPhone: ${block} ${index}`);
  return `+20159${String(DEMO_PHONE_BLOCK[block] + index).padStart(7, "0")}`;
}

// ── People who sign in ──────────────────────────────────────────────────────

type DemoAccount = PersonDef & { email: string; role: string; where: string; phoneIndex: number };
const BOTH = "Bright Path — Maadi + Heliopolis";
const MAADI = "Bright Path — Maadi";

/** Who to sign in with: the ten of the tour, and two more. `role` and `where` are the lines of the accounts table. */
export const DEMO_ACCOUNTS = {
  owner: { key: "demo:owner", first: "Tarek", last: "Mansour", email: mail("owner.demo"), role: "Owner (both branches) — demo center", where: BOTH, phoneIndex: 1 },
  manager: { key: "demo:manager", first: "Mona", last: "Sabry", email: mail("manager.demo"), role: "Manager — demo center", where: MAADI, phoneIndex: 2 },
  receptionist: { key: "demo:receptionist", first: "Rasha", last: "Fahmy", email: mail("receptionist.demo"), role: "Receptionist — demo center", where: MAADI, phoneIndex: 3 },
  accountant: { key: "demo:accountant", first: "Sherif", last: "Wagdy", email: mail("accountant.demo"), role: "Accountant — demo center", where: MAADI, phoneIndex: 4 },
  teacher: { key: "demo:teacher", first: "Karim", last: "Darwish", email: mail("teacher.demo"), role: "Teacher, yearly premium (busiest, both branches, full workspace, two assistants) — demo center", where: `${BOTH} + workspace “Karim's Physics”`, phoneIndex: 5 },
  teacherFree: { key: "demo:teacher-free", first: "Hanan", last: "Osman", email: mail("teacher.free"), role: "Teacher without premium — demo center", where: MAADI, phoneIndex: 6 },
  teacherPrivate: { key: "demo:teacher-private", first: "Sameh", last: "Lotfy", email: mail("teacher.private"), role: "Teacher, premium, with private students — demo center", where: MAADI, phoneIndex: 7 },
  assistant: { key: "demo:assistant", first: "Nourhan", last: "Taha", email: mail("assistant.demo"), role: "Assistant of teacher.demo (Co-teacher) — demo center", where: "— (works for Karim Darwish)", phoneIndex: 8 },
  student: { key: "demo:student", first: "Yassin", last: "Shawky", email: mail("student.demo"), role: "Student (four classes) — demo center", where: MAADI, phoneIndex: 9 },
  parent: { key: "demo:parent", first: "Hoda", last: "Khalil", email: mail("parent.demo"), role: "Parent (three children) — demo center", where: BOTH, phoneIndex: 10 },
  // Two more, because a linked private student and "Is this you?" both need somebody with an account of their own.
  studentPrivate: { key: "demo:student-private", first: "Salma", last: "Fekry", email: mail("student.private"), role: "Student a teacher brought (private, linked) — demo center", where: MAADI, phoneIndex: 11 },
  studentJoining: { key: "demo:student-joining", first: "Omar", last: "Fawzy", email: mail("student.joining"), role: "Student with a new number and an “Is this you?” question — demo center", where: BOTH, phoneIndex: 12 },
} as const satisfies Record<string, DemoAccount>;

/** People the seed names but nobody signs in as. */
export const DEMO_HELIOPOLIS_STAFF: (PersonDef & { role: StaffRole; phoneIndex: number })[] = [
  { key: "demo:h:manager", first: "Ashraf", last: "Naguib", role: "MANAGER", phoneIndex: 21 },
  { key: "demo:h:receptionist", first: "Samar", last: "Ragab", role: "RECEPTIONIST", phoneIndex: 22 },
];
export const DEMO_SECOND_ASSISTANT: PersonDef & { phoneIndex: number } = { key: "demo:assistant-2", first: "Mazen", last: "Saad", phoneIndex: 23 };

export const DEMO_TEACHERS = {
  karim: { ...DEMO_ACCOUNTS.teacher, subject: "Physics" },
  hanan: { ...DEMO_ACCOUNTS.teacherFree, subject: "Arabic" },
  sameh: { ...DEMO_ACCOUNTS.teacherPrivate, subject: "Chemistry" },
  hala: { key: "demo:t:hala", first: "Hala", last: "Mekky", phoneIndex: 31, subject: "Mathematics" },
  omar: { key: "demo:t:omar", first: "Omar", last: "Shehata", phoneIndex: 32, subject: "Mathematics" },
  rania: { key: "demo:t:rania", first: "Rania", last: "Helmy", phoneIndex: 33, subject: "English" },
  wael: { key: "demo:t:wael", first: "Wael", last: "Metwally", phoneIndex: 34, subject: "Physics" },
  dina: { key: "demo:t:dina", first: "Dina", last: "Moussa", phoneIndex: 35, subject: "Biology" },
  mina: { key: "demo:t:mina", first: "Mina", last: "Gerges", phoneIndex: 36, subject: "Mathematics" },
  yasmin: { key: "demo:t:yasmin", first: "Yasmin", last: "Radwan", phoneIndex: 37, subject: "English" },
  // Asked to bring private students: the request waits in Approvals.
  hesham: { key: "demo:t:hesham", first: "Hesham", last: "Bakr", phoneIndex: 38, subject: "Arabic" },
  // Her premium ended: her private students still come, and she can add no more.
  noha: { key: "demo:t:noha", first: "Noha", last: "Younes", phoneIndex: 39, subject: "Mathematics" },
  // Heliopolis only.
  ehab: { key: "demo:t:ehab", first: "Ehab", last: "Badawy", phoneIndex: 41, subject: "Arabic" },
  mervat: { key: "demo:t:mervat", first: "Mervat", last: "Adly", phoneIndex: 42, subject: "English" },
  rami: { key: "demo:t:rami", first: "Rami", last: "Wahba", phoneIndex: 43, subject: "Chemistry" },
  sherine: { key: "demo:t:sherine", first: "Sherine", last: "Kamal", phoneIndex: 44, subject: "Mathematics" },
  yasser: { key: "demo:t:yasser", first: "Yasser", last: "Hamdy", phoneIndex: 45, subject: "Mathematics" },
  nadia: { key: "demo:t:nadia", first: "Nadia", last: "Amer", phoneIndex: 46, subject: "Biology" },
} as const satisfies Record<string, PersonDef & { phoneIndex: number; subject: string }>;
export type DemoTeacherKey = keyof typeof DEMO_TEACHERS;

// ── Classes ─────────────────────────────────────────────────────────────────

/** Each class meets twice a week, on one of three pairs of days. Friday has revisions only. */
export const DAY_PAIRS = { satTue: [6, 2], sunWed: [0, 3], monThu: [1, 4] } as const;
export type DayPair = keyof typeof DAY_PAIRS;
export type Cut = { type: ShareType; value: number };
const fixed = (egp: number): Cut => ({ type: "FIXED", value: egp * 100 });
const percent = (value: number): Cut => ({ type: "PERCENTAGE", value });

export type DemoClass = {
  key: string;
  cohort: string;
  subject: string;
  teacher: DemoTeacherKey;
  days: DayPair;
  start: string;
  end: string;
  room: number;
  extraRoom?: number;
  /** EGP. */
  price: number;
  cut: Cut;
  /** How many of the cohort are in it (private students come on top). */
  size: number;
  booking?: "OFF" | "APPROVAL" | "INSTANT";
  requiresConfirmation?: boolean;
  /** Students a teacher brings himself (ADD6). */
  privateStudents?: number;
};
export type DemoCohort = { key: string; system: SystemKey; grade: string; size: number };

export type DemoBranch = {
  key: "maadi" | "heliopolis";
  slug: string;
  name: string;
  nameEn: string;
  themeColor: string;
  address: string;
  mapQuery: string;
  customMethod: { en: string };
  rooms: { name: string; capacity: number }[];
  /** Rooms that open into one. */
  link: [number, number] | null;
  cohorts: DemoCohort[];
  classes: DemoClass[];
  teachers: DemoTeacherKey[];
};

const S14 = { start: "14:00", end: "15:30" };
const S16 = { start: "16:00", end: "17:30" };
const S18 = { start: "18:00", end: "19:30" };
const S20 = { start: "20:00", end: "21:30" };

export const DEMO_BRANCHES: DemoBranch[] = [
  {
    key: "maadi",
    slug: "bright-path-maadi",
    name: "الطريق المشرق — المعادي",
    nameEn: "Bright Path — Maadi",
    themeColor: "#0f766e",
    address: "Road 9, Maadi, Cairo",
    mapQuery: "Road+9+Maadi+Cairo",
    customMethod: { en: "Fawry" },
    rooms: [
      { name: "Hall A", capacity: 45 },
      { name: "Hall B", capacity: 35 },
      { name: "Room 1", capacity: 36 },
      { name: "Room 2", capacity: 30 },
      { name: "Room 3", capacity: 24 },
      { name: "Lab", capacity: 20 },
    ],
    link: [0, 1],
    cohorts: [
      { key: "EG9", system: "EG", grade: "Grade 9", size: 22 },
      { key: "EG10", system: "EG", grade: "Grade 10", size: 26 },
      { key: "EG11", system: "EG", grade: "Grade 11", size: 30 },
      { key: "EG12", system: "EG", grade: "Grade 12", size: 42 },
      { key: "IG10", system: "IG", grade: "Grade 10", size: 20 },
      { key: "IG11", system: "IG", grade: "Grade 11", size: 16 },
      { key: "US11", system: "US", grade: "Grade 11", size: 10 },
      { key: "US12", system: "US", grade: "Grade 12", size: 12 },
    ],
    teachers: ["karim", "hanan", "sameh", "hala", "omar", "rania", "wael", "dina", "mina", "yasmin", "hesham", "noha"],
    // A cohort's classes never share a day and an hour, nor do a teacher's or a room's.
    classes: [
      { key: "m-phys12", cohort: "EG12", subject: "Physics", teacher: "karim", days: "satTue", ...S18, room: 0, extraRoom: 1, price: 150, cut: percent(25), size: 34, booking: "APPROVAL" },
      { key: "m-math12", cohort: "EG12", subject: "Mathematics", teacher: "hala", days: "sunWed", ...S16, room: 2, price: 140, cut: fixed(35), size: 28 },
      { key: "m-chem12", cohort: "EG12", subject: "Chemistry", teacher: "sameh", days: "monThu", ...S18, room: 0, price: 140, cut: percent(30), size: 16, privateStudents: 26 },
      { key: "m-arab12", cohort: "EG12", subject: "Arabic", teacher: "hanan", days: "satTue", ...S16, room: 2, price: 110, cut: fixed(30), size: 32, requiresConfirmation: true },
      { key: "m-eng12", cohort: "EG12", subject: "English", teacher: "rania", days: "sunWed", ...S18, room: 3, price: 120, cut: percent(25), size: 26, booking: "INSTANT" },
      { key: "m-bio12", cohort: "EG12", subject: "Biology", teacher: "dina", days: "monThu", ...S16, room: 3, price: 130, cut: fixed(35), size: 18 },
      { key: "m-phys12b", cohort: "EG12", subject: "Physics", teacher: "wael", days: "sunWed", ...S20, room: 4, price: 120, cut: fixed(30), size: 8 },
      { key: "m-phys11", cohort: "EG11", subject: "Physics", teacher: "karim", days: "satTue", ...S16, room: 0, price: 130, cut: percent(25), size: 24, booking: "OFF" },
      { key: "m-math11", cohort: "EG11", subject: "Mathematics", teacher: "hala", days: "satTue", ...S18, room: 2, price: 130, cut: fixed(30), size: 22 },
      { key: "m-arab11", cohort: "EG11", subject: "Arabic", teacher: "hesham", days: "sunWed", ...S16, room: 3, price: 100, cut: fixed(25), size: 20 },
      { key: "m-eng11", cohort: "EG11", subject: "English", teacher: "rania", days: "monThu", ...S16, room: 2, price: 110, cut: percent(25), size: 18 },
      { key: "m-math10", cohort: "EG10", subject: "Mathematics", teacher: "omar", days: "satTue", ...S16, room: 3, price: 110, cut: fixed(25), size: 21, requiresConfirmation: true },
      { key: "m-arab10", cohort: "EG10", subject: "Arabic", teacher: "hanan", days: "sunWed", ...S18, room: 2, price: 90, cut: fixed(25), size: 19 },
      { key: "m-eng10", cohort: "EG10", subject: "English", teacher: "yasmin", days: "monThu", ...S14, room: 3, price: 100, cut: percent(20), size: 15 },
      { key: "m-math9", cohort: "EG9", subject: "Mathematics", teacher: "omar", days: "monThu", ...S16, room: 4, price: 90, cut: fixed(20), size: 19 },
      { key: "m-eng9", cohort: "EG9", subject: "English", teacher: "yasmin", days: "satTue", ...S14, room: 4, price: 90, cut: percent(20), size: 15 },
      { key: "m-phys-ig10", cohort: "IG10", subject: "Physics", teacher: "karim", days: "sunWed", ...S16, room: 5, price: 260, cut: percent(20), size: 18 },
      { key: "m-math-ig10", cohort: "IG10", subject: "Mathematics", teacher: "mina", days: "satTue", ...S18, room: 4, price: 250, cut: fixed(60), size: 17 },
      { key: "m-chem-ig10", cohort: "IG10", subject: "Chemistry", teacher: "sameh", days: "sunWed", ...S18, room: 4, price: 250, cut: percent(25), size: 7, privateStudents: 14, requiresConfirmation: true },
      { key: "m-math-ig11", cohort: "IG11", subject: "Mathematics", teacher: "mina", days: "monThu", ...S18, room: 5, price: 260, cut: fixed(60), size: 14 },
      { key: "m-bio-ig11", cohort: "IG11", subject: "Biology", teacher: "dina", days: "satTue", ...S20, room: 5, price: 250, cut: percent(25), size: 10 },
      { key: "m-math-us11", cohort: "US11", subject: "Mathematics", teacher: "noha", days: "satTue", ...S16, room: 4, price: 220, cut: percent(25), size: 7, privateStudents: 10 },
      { key: "m-eng-us11", cohort: "US11", subject: "English", teacher: "yasmin", days: "sunWed", ...S14, room: 5, price: 210, cut: fixed(50), size: 8 },
      { key: "m-phys-us12", cohort: "US12", subject: "Physics", teacher: "karim", days: "monThu", ...S20, room: 5, price: 240, cut: percent(20), size: 9, requiresConfirmation: true },
    ],
  },
  {
    key: "heliopolis",
    slug: "bright-path-heliopolis",
    name: "الطريق المشرق — مصر الجديدة",
    nameEn: "Bright Path — Heliopolis",
    themeColor: "#1d4ed8",
    address: "Baghdad Street, Heliopolis, Cairo",
    mapQuery: "Baghdad+Street+Heliopolis+Cairo",
    customMethod: { en: "Bank card" },
    rooms: [
      { name: "Main Hall", capacity: 40 },
      { name: "Room 1", capacity: 28 },
      { name: "Room 2", capacity: 22 },
      { name: "Room 3", capacity: 18 },
    ],
    link: null,
    cohorts: [
      { key: "H-EG11", system: "EG", grade: "Grade 11", size: 26 },
      { key: "H-EG12", system: "EG", grade: "Grade 12", size: 34 },
      { key: "H-IG10", system: "IG", grade: "Grade 10", size: 16 },
      { key: "H-US10", system: "US", grade: "Grade 10", size: 14 },
    ],
    teachers: ["karim", "hala", "ehab", "mervat", "rami", "sherine", "yasser", "nadia"],
    classes: [
      { key: "h-phys12", cohort: "H-EG12", subject: "Physics", teacher: "karim", days: "sunWed", ...S20, room: 0, price: 140, cut: percent(25), size: 27 },
      { key: "h-phys11", cohort: "H-EG11", subject: "Physics", teacher: "karim", days: "monThu", ...S16, room: 0, price: 120, cut: percent(25), size: 20 },
      { key: "h-math12", cohort: "H-EG12", subject: "Mathematics", teacher: "hala", days: "monThu", ...S18, room: 0, price: 130, cut: fixed(35), size: 24, requiresConfirmation: true },
      { key: "h-math11", cohort: "H-EG11", subject: "Mathematics", teacher: "hala", days: "sunWed", ...S20, room: 1, price: 120, cut: fixed(30), size: 18 },
      { key: "h-arab12", cohort: "H-EG12", subject: "Arabic", teacher: "ehab", days: "satTue", ...S16, room: 0, price: 100, cut: fixed(25), size: 22 },
      { key: "h-arab11", cohort: "H-EG11", subject: "Arabic", teacher: "ehab", days: "satTue", ...S18, room: 1, price: 90, cut: fixed(25), size: 16 },
      { key: "h-eng12", cohort: "H-EG12", subject: "English", teacher: "mervat", days: "sunWed", ...S16, room: 1, price: 110, cut: percent(25), size: 18 },
      { key: "h-chem12", cohort: "H-EG12", subject: "Chemistry", teacher: "rami", days: "satTue", ...S18, room: 0, price: 130, cut: percent(30), size: 16 },
      { key: "h-math-ig10", cohort: "H-IG10", subject: "Mathematics", teacher: "sherine", days: "monThu", ...S16, room: 2, price: 240, cut: fixed(55), size: 13 },
      { key: "h-eng-ig10", cohort: "H-IG10", subject: "English", teacher: "mervat", days: "satTue", ...S16, room: 2, price: 220, cut: percent(25), size: 11 },
      { key: "h-math-us10", cohort: "H-US10", subject: "Mathematics", teacher: "yasser", days: "sunWed", ...S18, room: 3, price: 210, cut: fixed(50), size: 12 },
      { key: "h-bio-us10", cohort: "H-US10", subject: "Biology", teacher: "nadia", days: "monThu", ...S18, room: 3, price: 200, cut: percent(25), size: 9 },
    ],
  },
];

/** What a teacher's students give them, on average: some are ahead. */
export const DEMO_TEACHER_SCORE: Record<DemoTeacherKey, number> = {
  karim: 4.8, hanan: 4.5, sameh: 4.6, hala: 4.7, omar: 4.1, rania: 4.4, wael: 3.6, dina: 4.3, mina: 4.5,
  yasmin: 4.0, hesham: 3.8, noha: 4.2, ehab: 4.1, mervat: 4.3, rami: 3.9, sherine: 4.4, yasser: 4.0, nadia: 4.6,
};

// ── Students with a story ───────────────────────────────────────────────────

/** A student the tour names. `habit` is how they come (`people.ts`). */
export type DemoNamed = {
  key: string;
  cohort: string;
  first: string;
  last: string;
  habit: Habit;
  /** The classes they are in; the others of the cohort are shared out. */
  classes: string[];
  /** A child of parent.demo. */
  child?: true;
  /** A second record at this branch, for the child at both. */
  also?: { cohort: string; classes: string[] };
  note?: string;
};
/** never missed · as most do · often away · came, then stopped */
export type Habit = "star" | "steady" | "weak" | "slipping" | "gone";

export const DEMO_NAMED: DemoNamed[] = [
  { key: "student", cohort: "EG12", first: DEMO_ACCOUNTS.student.first, last: DEMO_ACCOUNTS.student.last, habit: "star", classes: ["m-phys12", "m-math12", "m-chem12", "m-eng12"] },
  { key: "malak", cohort: "EG12", first: "Malak", last: "Khalil", habit: "star", classes: ["m-phys12", "m-arab12", "m-bio12"], child: true, note: "doing well" },
  { key: "ziad", cohort: "EG11", first: "Ziad", last: "Khalil", habit: "weak", classes: ["m-phys11", "m-math11"], child: true, note: "often absent" },
  { key: "farida", cohort: "IG10", first: "Farida", last: "Khalil", habit: "steady", classes: ["m-phys-ig10", "m-math-ig10"], child: true, also: { cohort: "H-IG10", classes: ["h-eng-ig10"] }, note: "at both branches" },
  { key: "adam", cohort: "EG12", first: "Adam", last: "Rizk", habit: "slipping", classes: ["m-phys12", "m-math12"], note: "stopped coming" },
  { key: "jana", cohort: "EG12", first: "Jana", last: "Salah", habit: "steady", classes: ["m-phys12", "m-arab12"], note: "homework not done three times" },
];

/** A center in its free days (D-SUB-11), for KayEdu's console only: nobody signs in there. */
export const DEMO_TRIAL = {
  org: { name: "مركز خطوة للأمام", nameEn: "Step Ahead Center", maxBranches: 1 },
  branch: { slug: "step-ahead-giza", name: "خطوة للأمام — الجيزة", nameEn: "Step Ahead — Giza", themeColor: "#7c3aed" },
  owner: { first: "Ashraf", last: "Adly", phoneIndex: 24 },
};
