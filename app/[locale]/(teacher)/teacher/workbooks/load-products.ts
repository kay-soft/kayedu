import type { WorkbookKind } from "@prisma/client";
import { getLocale } from "next-intl/server";

import type { PlaceOption } from "@/app/[locale]/(teacher)/teacher/workbooks/place-filter";
import { ctxCan } from "@/lib/auth/tenant";
import { getTeacherWorkspaceScope } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { ownedWorkspaceSources, type EarningsSource } from "@/lib/db/teacher-earnings";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { mergeTeacherSales, teacherProductsAt, teacherSalesAt } from "@/lib/db/teacher-workbooks";
import { centreTimeZone, commonTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { parseTeacherWorkbookPeriod, parseTeacherWorkbookTab } from "@/lib/validation/teacher-workbooks";

/**
 * AA8 (T48) — what Teacher → Workbooks and Teacher → Codes read. The places
 * are the branches in view that let the teacher see their own products
 * (`workbook.own.view`, each with the teacher's window there) and every
 * PERSONAL workspace they own (Z8, with their own window). The page gates
 * first (`teacherWorkbooksGate`). `?place=` narrows to one of those places
 * only — an id outside them reads as everywhere.
 */
export async function loadTeacherProducts(
  raw: Record<string, string | undefined>,
  options: { kind?: WorkbookKind } = {},
) {
  const scope = await getTeacherWorkspaceScope();
  const locale = await getLocale();
  const now = new Date();
  const user = scope.user;
  const granting = scope.inView.filter((ctx) => ctxCan(ctx, "workbook.own.view"));
  const branchPlaces: EarningsSource[] = granting.map((ctx) => ({
    kind: "BRANCH",
    centerId: ctx.center.id,
    name: branchName(ctx.center, locale),
    timeZone: centreTimeZone(ctx.settings),
    floor: teacherPortalHistoryFloor({ user, settings: ctx.settings }, now),
    withSettlements: false,
  }));
  const workspacePlaces = await ownedWorkspaceSources(prisma, user.id, user.teacherHistoryDays, now);
  const allPlaces = [...branchPlaces, ...workspacePlaces];
  const placeFilter = allPlaces.some((place) => place.centerId === raw.place) ? (raw.place ?? null) : null;
  const places = placeFilter ? allPlaces.filter((place) => place.centerId === placeFilter) : allPlaces;

  const choice = parseTeacherWorkbookPeriod(raw);
  const tab = parseTeacherWorkbookTab(raw.tab);
  const [products, perPlaceSales] = await Promise.all([
    Promise.all(places.map((place) => teacherProductsAt(prisma, place, user.id, choice, options, now))),
    tab === "sales"
      ? Promise.all(places.map((place) => teacherSalesAt(prisma, place, user.id, choice, options, now)))
      : Promise.resolve(null),
  ]);
  const placeOptions: PlaceOption[] = allPlaces.map((place) => ({
    id: place.centerId,
    name: place.name,
    workspace: place.kind === "WORKSPACE",
  }));
  const todayIso = dateKey(todayInTimezone(commonTimeZone(allPlaces.map((place) => place.timeZone)), now));
  return {
    places: products,
    sales: perPlaceSales ? mergeTeacherSales(perPlaceSales) : null,
    tab,
    choice,
    todayIso,
    placeOptions,
    placeFilter,
  };
}
