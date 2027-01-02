/**
 * Every page of every account of the demo tour (SEED decision 8), opened on the
 * server exactly as the app would (`page-output.ts`), and what is empty on it:
 * an empty state, or a card whose figure is 0.
 *
 * A page whose list is drawn in the browser (a client component) hides its empty
 * state from this: for the reception cards, the Schedule, the catalog and the
 * rosters, the list the page was sent is checked instead (`demo-verify.ts`).
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { PrismaClient, Role } from "@prisma/client";

import { navForExperience } from "../../components/shell/nav.ts";
import { assistantNavItems } from "../../lib/assistant-nav.ts";
import { resolveAssistantActing } from "../../lib/db/assistant-acting.ts";
import { loadPermissionGrants } from "../../lib/db/permissions.ts";
import { DEFAULT_TIMEZONE, addDays, dateKey, todayInTimezone } from "../../lib/scheduling.ts";
import type { PageOutput, PageRequest } from "./page-output.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const APP = join(ROOT, "app", "[locale]");

/** The file behind an address of a menu. */
export function pageFile(href: string): string {
  const path = href.split("/").filter(Boolean);
  for (const group of ["", ...readdirSync(APP).filter((name) => name.startsWith("("))]) {
    const file = join("app", "[locale]", group, ...path, "page.tsx");
    if (existsSync(join(ROOT, file))) return file.replaceAll("\\", "/");
  }
  throw new Error(`No page for ${href}`);
}

export type Span = "today" | "week" | "month" | "last month";
export const SPANS: Span[] = ["today", "week", "month", "last month"];
/** The pages that take dates: each is opened for today, the last 7 days, this month and last month. */
const DATED = new Set(["/analytics", "/analytics/discounts", "/analytics/method-corrections", "/expenses", "/sessions", "/settlements", "/audit", "/teacher/sessions", "/teacher/earnings", "/teacher/settlements"]);
/** These take a month. */
const MONTHLY = new Set(["/teacher/calendar", "/student/calendar", "/parent/calendar"]);

export function spanDays(span: Span, today: Date): { from: Date; to: Date } {
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  if (span === "today") return { from: today, to: today };
  if (span === "week") return { from: addDays(today, -6), to: today };
  if (span === "month") return { from: first, to: today };
  return { from: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)), to: addDays(first, -1) };
}

export type DemoPage = PageRequest & { who: string; href: string; span: Span | null };

/** One address for one person: once, or once for each span. */
function visits(who: string, userId: string, href: string, today: Date, more: Partial<PageRequest> = {}, file = pageFile(href)): DemoPage[] {
  const base = { who, userId, href, file, ...more };
  if (MONTHLY.has(href)) {
    return (["month", "last month"] as const).map((span) => ({ ...base, span, search: { ...more.search, month: dateKey(spanDays(span, today).from).slice(0, 7) } }));
  }
  if (!DATED.has(href)) return [{ ...base, span: null }];
  return SPANS.map((span) => {
    const { from, to } = spanDays(span, today);
    return { ...base, span, search: { ...more.search, range: "range", from: dateKey(from), to: dateKey(to) } };
  });
}

export type DemoWorld = {
  organizationId: string;
  maadi: string;
  heliopolis: string;
  workspace: string;
  adminId: string;
  /** user id by the local part of the address. */
  users: Record<string, string>;
};

/** Every page: the menus as the app builds them, and an example of each page behind a row. */
export async function demoPages(prisma: PrismaClient, world: DemoWorld, now = new Date()): Promise<DemoPage[]> {
  const today = todayInTimezone(DEFAULT_TIMEZONE, now);
  const { users, maadi, heliopolis, workspace } = world;
  const pages: DemoPage[] = [];
  const add = (...args: Parameters<typeof visits>) => void pages.push(...visits(...args));

  const staff: [string, Role, string, string][] = [
    ["owner.demo", "OWNER", maadi, "Maadi"], ["owner.demo", "OWNER", heliopolis, "Heliopolis"], ["manager.demo", "MANAGER", maadi, "Maadi"],
    ["receptionist.demo", "RECEPTIONIST", maadi, "Maadi"], ["accountant.demo", "ACCOUNTANT", maadi, "Maadi"],
  ];
  for (const [name, role, centerId, branch] of staff) {
    const grants = await loadPermissionGrants(prisma, centerId, role);
    const at = { cookies: { kayedu_center: centerId } };
    for (const item of navForExperience("center", role, grants)) add(`${name} @ ${branch}`, users[name], item.href, today, at);
    if (role === "OWNER") {
      for (const href of ["/analytics/discounts", "/analytics/method-corrections", "/reception/fast", "/settings/staff", "/settings/rooms", "/settings/hours", "/settings/payment-methods", "/settings/catalog", "/settings/terms", "/settings/permissions", "/settings/export"]) {
        add(`${name} @ ${branch}`, users[name], href, today, at);
      }
    }
  }
  add("owner.demo @ both branches", users["owner.demo"], "/analytics", today, { cookies: { kayedu_center: world.organizationId } });

  for (const name of ["teacher.demo", "teacher.free", "teacher.private"]) {
    const grants = await loadPermissionGrants(prisma, maadi, "TEACHER");
    for (const item of navForExperience("teacher", "TEACHER", grants)) add(name, users[name], item.href, today);
  }
  add("teacher.private", users["teacher.private"], "/teacher/students/private", today);

  const teacherId = users["teacher.demo"];
  const acting = await resolveAssistantActing(prisma, { assistantUserId: users["assistant.demo"], teacherUserId: teacherId, now });
  if (!acting) throw new Error("assistant.demo has no teacher");
  for (const { href } of assistantNavItems(teacherId, acting)) add("assistant.demo", users["assistant.demo"], href.replace(teacherId, "[teacherId]"), today, { params: { teacherId } });
  for (const item of navForExperience("student", "STUDENT")) for (const name of ["student.demo", "student.private"]) add(name, users[name], item.href, today);
  const children = await prisma.familyLink.findMany({ where: { parentUserId: users["parent.demo"] }, select: { studentUserId: true } });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: children.map((child) => child.studentUserId) } }, select: { id: true, firstName: true } })).map((child) => [child.id, child.firstName]));
  const records = await prisma.studentProfile.findMany({ where: { centerId: maadi, userId: { in: [...names.keys()] } }, select: { id: true, userId: true } });
  for (const { id, userId } of records) for (const item of navForExperience("parent", "PARENT")) add(`parent.demo (${names.get(userId)})`, users["parent.demo"], item.href, today, { search: { child: id } });
  for (const item of navForExperience("admin", "PLATFORM_ADMIN")) add("platform admin", world.adminId, item.href, today);
  for (const href of ["/admin/billing/organizations/[id]", "/admin/organizations/[id]"]) add("platform admin", world.adminId, href, today, { params: { id: world.organizationId } });
  add("platform admin", world.adminId, "/admin/centers/[id]", today, { params: { id: maadi } });
  const homes = [["owner.demo", "center"], ["manager.demo", "center"], ["receptionist.demo", "center"], ["accountant.demo", "center"], ["teacher.demo", "teacher"], ["teacher.free", "teacher"], ["teacher.private", "teacher"], ["student.demo", "student"], ["parent.demo", "parent"]] as const;
  for (const [name, from] of homes) {
    const inShell = { search: { from }, ...(from === "center" ? { cookies: { kayedu_center: maadi } } : {}) };
    add(name, users[name], "/notifications", today, inShell);
    add(name, users[name], "/account", today, inShell);
  }

  // Behind a row: one of each.
  const at = { cookies: { kayedu_center: maadi } };
  const owner = users["owner.demo"];
  const mine = { centerId: maadi, teacherId };
  const [student, group, session, book, wsClass, wsSession, wsStudent, membership, called] = await Promise.all([
    prisma.studentProfile.findFirstOrThrow({ where: { centerId: maadi, userId: users["student.demo"] }, select: { id: true } }),
    prisma.classGroup.findFirstOrThrow({ where: { ...mine, enrollments: { some: { studentProfile: { userId: users["student.demo"] } } } }, orderBy: { price: "desc" }, select: { id: true } }),
    prisma.session.findFirstOrThrow({ where: { ...mine, closedAt: { not: null }, date: { lt: today }, classGroup: { enrollments: { some: { studentProfile: { userId: users["student.demo"] } } } }, notebookHomework: { isNot: null }, workbookSales: { some: {} } }, orderBy: { date: "desc" }, select: { id: true } }),
    prisma.workbook.findFirstOrThrow({ where: { centerId: maadi, deletedAt: null, sales: { some: {} } }, orderBy: { sales: { _count: "desc" } }, select: { id: true } }),
    prisma.classGroup.findFirstOrThrow({ where: { centerId: workspace }, orderBy: { enrollments: { _count: "desc" } }, select: { id: true } }),
    prisma.session.findFirstOrThrow({ where: { centerId: workspace, closedAt: { not: null }, status: "COMPLETED" }, orderBy: { date: "desc" }, select: { id: true } }),
    prisma.studentProfile.findFirstOrThrow({ where: { centerId: workspace, attendees: { some: {} } }, select: { id: true } }),
    prisma.membership.findFirstOrThrow({ where: { centerId: maadi, userId: teacherId, role: "TEACHER" }, select: { id: true } }),
    prisma.studentContact.findFirstOrThrow({ where: { centerId: maadi }, orderBy: { createdAt: "desc" }, select: { studentProfileId: true } }),
  ]);
  for (const [href, id] of [["/students/[id]", student.id], ["/students/[id]/report", student.id], ["/classes/[id]", group.id], ["/sessions/[id]", session.id], ["/students/[id]", called.studentProfileId], ["/teachers/[id]", membership.id], ["/workbooks/[id]", book.id]] as const) {
    add("owner.demo @ Maadi", owner, href, today, { ...at, params: { id } });
  }
  for (const [href, id] of [["/teacher/classes/[id]", group.id], ["/teacher/sessions/[id]", session.id], ["/teacher/students/[id]", student.id]] as const) add("teacher.demo", teacherId, href, today, { params: { id } });
  for (const part of ["", "/sessions", "/students", "/workbooks", "/settings"]) add("teacher.demo", teacherId, `/teacher/workspaces/[id]${part}`, today, { params: { id: workspace } });
  add("teacher.demo", teacherId, "/teacher/workspaces/[id]/classes/[classId]", today, { params: { id: workspace, classId: wsClass.id } });
  add("teacher.demo", teacherId, "/teacher/workspaces/[id]/sessions/[sessionId]", today, { params: { id: workspace, sessionId: wsSession.id } });
  add("teacher.demo", teacherId, "/teacher/workspaces/[id]/students/[studentId]", today, { params: { id: workspace, studentId: wsStudent.id } });
  add("student.demo", users["student.demo"], "/student/classes/[centerId]/[classId]", today, { params: { centerId: maadi, classId: group.id } });
  add("student.demo", users["student.demo"], "/student/sessions/[centerId]/[sessionId]", today, { params: { centerId: maadi, sessionId: session.id } });
  return pages;
}

const EMPTY = "flex flex-col items-center justify-center gap-3 rounded-xl text-center";
const TITLE = /text-sm font-semibold text-text-primary","children":"((?:[^"\\]|\\.)*)"/;
const ZERO = /"className":"(?=[^"]*\bfont-bold\b)(?=[^"]*\btabular-nums\b)(?=[^"]*\btext-text-secondary\b)[^"]*","children":(\[[^\]]*\]|"[^"]*"|\d+)/g;

/** Pages that hand their list to the browser: the list, by the name it is sent under, has to hold something. */
const SENT_LISTS: Record<string, string[]> = {
  "/reception": ["cards"], "/schedule": ["sessions", "rooms", "days"], "/settings/hours": ["weekly", "upcoming"], "/settings/rooms": ["rooms"], "/settings/payment-methods": ["records"], "/settings/terms": ["records"],
  "/settings/catalog": ["open", "closed"], "/classes/[id]": ["roster", "slots"], "/sessions/[id]": ["rows", "workbooks"], "/teacher/workspaces/[id]/classes/[classId]": ["students"], "/teacher/workspaces/[id]/sessions/[sessionId]": ["rows"], "/admin/catalog": ["subjects"],
};

/** The words of each empty state on a page, `0 · label` for each card at zero, and each list sent empty. */
export function emptyOn(href: string, { output }: Pick<PageOutput, "output">): string[] {
  const found: string[] = (SENT_LISTS[href] ?? []).filter((name) => !new RegExp(`"${name}":\\[[^\\]]`).test(output)).map((name) => `nothing in the list "${name}"`);
  for (let from = output.indexOf(EMPTY); from >= 0; from = output.indexOf(EMPTY, from + 1)) {
    found.push(TITLE.exec(output.slice(from, from + 6_000))?.[1] ?? "(an empty state with no title)");
  }
  for (const zero of output.matchAll(ZERO)) {
    const before = output.slice(Math.max(0, zero.index - 900), zero.index);
    const label = [...before.matchAll(/"children":"((?:[^"\\]|\\.)+)"/g)].at(-1)?.[1] ?? "?";
    found.push(`0 · ${label}`);
  }
  return [...new Set(found)];
}
