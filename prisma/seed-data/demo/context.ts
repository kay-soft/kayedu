/** What every part of the demo center's seed is handed, and the few helpers they share. */
import { createHash } from "node:crypto";

import type { Center, CenterPaymentMethod, Prisma, PrismaClient, Room, User } from "@prisma/client";

import { auditRowData } from "../../../lib/db/audit-row.ts";
import { DEFAULT_TIMEZONE, addDays, dateKey, todayInTimezone, zonedDateTimeToUtc } from "../../../lib/scheduling.ts";
import type { Catalog } from "../catalog.ts";
import { toMinutes } from "../helpers.ts";
import type { PersonDef } from "../plan.ts";
import type { DemoBranch, DemoClass, DemoTeacherKey, Habit } from "./plan.ts";

export const TZ = DEFAULT_TIMEZONE;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export type DemoDeps = {
  prisma: PrismaClient;
  line: (text?: string) => void;
  /** Gives a person their sign-in, when their address is on the seed's list. */
  linkAuth: (user: User, def: PersonDef) => Promise<User>;
  catalog: Catalog;
  adminId: string;
  /** A throwaway local database: nobody has a sign-in. */
  local: boolean;
};

export type DemoStudent = {
  key: string;
  userId: string;
  profileId: string;
  cohort: string;
  first: string;
  last: string;
  habit: Habit;
  /** 0 … 1: when in the history they joined (0 = were there from the start). */
  joined: number;
  hasPhone: boolean;
  /** Private: whose they are (ADD6). */
  broughtBy?: DemoTeacherKey;
};

export type DemoClassRow = { def: DemoClass; id: string; teacherId: string; roomId: string; extraRoomIds: string[]; price: number };

export type DemoCentre = {
  def: DemoBranch;
  center: Center;
  id: string;
  ownerId: string;
  managerId: string;
  receptionistId: string;
  accountantId: string | null;
  teacherIds: Record<DemoTeacherKey, string>;
  rooms: Room[];
  methods: CenterPaymentMethod[];
  classes: DemoClassRow[];
  students: DemoStudent[];
  /** A teacher's private workspace: no cut, no discounts, no payouts, no ratings, and everything is done by the teacher. */
  personal?: true;
};

export type Demo = DemoDeps & {
  /** The moment the demo center was first seeded: every past day is counted from it, so a second run finds what the first wrote. */
  anchor: Date;
  /** Its day in Cairo. */
  today: Date;
  historyStart: Date;
  organizationId: string;
  people: Record<string, string>;
  maadi: DemoCentre;
  heliopolis: DemoCentre;
  /** "Karim's Physics", once it is made. */
  workspace?: DemoCentre;
};

/** The same id for the same thing, on every run: a row written twice is one row. */
export function demoId(...parts: (string | number)[]): string {
  const hex = createHash("sha256").update(["bright-path", ...parts].join("|")).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** An instant on a Cairo day. */
export function at(day: Date, time: string, plusMinutes = 0): Date {
  return zonedDateTimeToUtc(dateKey(day), toMinutes(time) + plusMinutes, TZ);
}
export const daysAgo = (demo: Pick<Demo, "today">, days: number) => addDays(demo.today, -days);
export const cairoDay = (moment: Date) => todayInTimezone(TZ, moment);

/** Stops the seed with the writer's own refusal. */
export function must<T extends { ok: boolean }>(what: string, result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`Bright Path — ${what}: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

/** An audit row dated when the thing happened, through the app's own check of what a row may carry. */
export function pastAudit(when: Date, input: Parameters<typeof auditRowData>[0]): Prisma.AuditLogCreateManyInput {
  return { ...auditRowData(input), createdAt: when } as Prisma.AuditLogCreateManyInput;
}

/** `createMany` in pieces: a statement stays small on a slow connection. */
export async function inPieces<T>(rows: readonly T[], write: (piece: T[]) => Promise<{ count: number }>, size = 500): Promise<number> {
  let count = 0;
  for (let from = 0; from < rows.length; from += size) count += (await write(rows.slice(from, from + size))).count;
  return count;
}
