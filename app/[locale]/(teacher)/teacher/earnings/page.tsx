import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { EarningsView } from "@/components/teacher/earnings/earnings-view";
import { PageHeader } from "@/components/shared/page-header";
import { ctxCan, requireTeacherUser } from "@/lib/auth/tenant";
import { getTeacherScope } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { EMPTY_TEACHER_WORKBOOK_LINE, teacherWorkbookLine, type TeacherWorkbookLine } from "@/lib/db/analytics";
import {
  earningsClassLabels,
  earningsParts,
  ownedWorkspaceSources,
  partSources,
  privateMoneyByMethod,
  summarizeEarnings,
  teacherEarnings,
  type EarningsSource,
} from "@/lib/db/teacher-earnings";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, commonTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { EARNINGS_PARTS, parseEarningsPart, parseEarningsPeriod } from "@/lib/validation/earnings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Earnings");
  return { title: t("title") };
}

/**
 * Teacher → Earnings (W8d — D-W25, D-W29, D-W41; docs/04 §11.38). Every
 * branch in view where the teacher may see their own earnings
 * (`analytics.own.view`, SEC-15 — under All branches every such branch, or the
 * one the switcher picked) and every PERSONAL workspace they own, each read by
 * its own scoped query (`lib/db/teacher-earnings.ts`) and unioned in memory.
 * The teacher's own window everywhere: `teacherHistoryDays` (U6) — no centre
 * window binds the teacher's portal. A workspace-only account reaches it from
 * the minimal shell; an account with neither sees the empty state.
 *
 * BUG8 (note 38, D-BUG8-9): in four parts, each with its total and chosen in the
 * address (`?part=`) — All together, Classes and sessions at centers, Private
 * classes (with its money by payment method) and Workbooks and codes. The three
 * parts add up to All (`earningsParts`).
 *
 * Z6 (D-Z06 item 7): the workbooks part has the teacher's line at each branch —
 * copies sold, earned and paid in the period (the same clamped range), and
 * owed now — where the teacher may see their own workbooks
 * (`workbook.own.view`). A deleted workbook keeps counting.
 *
 * Z8 (D-Z08 item 5): and at each workspace, the teacher's own workbook and
 * code sales there, over the same clamped range — copies and codes sold and
 * what they earned (all of it: the cut is 0, and nothing is paid out). A
 * workspace's products are read from its own `centerId` only.
 */
export default async function TeacherEarningsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireTeacherUser();
  const raw = await searchParams;
  const choice = parseEarningsPeriod(raw);
  const part = parseEarningsPart(raw.part);
  const [t, locale] = await Promise.all([getTranslations("Earnings"), getLocale()]);
  const now = new Date();

  const scope = session.hasCenter ? await getTeacherScope() : null;
  const user = scope?.user ?? session.user;
  const branchSources: EarningsSource[] = (scope?.inView ?? [])
    .filter((ctx) => ctxCan(ctx, "analytics.own.view"))
    .map((ctx) => ({
      kind: "BRANCH",
      centerId: ctx.center.id,
      name: branchName(ctx.center, locale),
      timeZone: centreTimeZone(ctx.settings),
      floor: teacherPortalHistoryFloor({ user, settings: ctx.settings }, now),
      withSettlements: true,
    }));
  const workspaceSources = await ownedWorkspaceSources(prisma, user.id, user.teacherHistoryDays, now);
  const sources = [...branchSources, ...workspaceSources];

  const result = await teacherEarnings(prisma, user.id, sources, choice, now);
  const shown = partSources(result.sources, part);
  const [classLabels, methods] = await Promise.all([
    part === "all" ? {} : earningsClassLabels(prisma, shown, locale),
    part === "private" ? privateMoneyByMethod(prisma, user.id, shown) : null,
  ]);
  const workbookBranches = new Set(
    (scope?.inView ?? []).filter((ctx) => ctxCan(ctx, "workbook.own.view")).map((ctx) => ctx.center.id),
  );
  const workbookLines: Record<string, TeacherWorkbookLine> = Object.fromEntries(
    await Promise.all(
      result.sources
        // Z8: every owned workspace too — the owner sees their own products there.
        .filter((entry) => entry.source.kind === "WORKSPACE" || workbookBranches.has(entry.source.centerId))
        .map(async (entry) => {
          // A period wholly before the window reads nothing; owed is a balance either way.
          const line = await teacherWorkbookLine(
            prisma,
            entry.source.centerId,
            user.id,
            entry.range ? { from: entry.range.start, to: entry.range.end } : { from: null, to: null },
            entry.source.timeZone,
          );
          const value = entry.range ? line : { ...EMPTY_TEACHER_WORKBOOK_LINE, owed: line.owed, any: line.any };
          return [entry.source.centerId, value] as const;
        }),
    ),
  );
  const todayIso = dateKey(todayInTimezone(commonTimeZone(sources.map((source) => source.timeZone)), now));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <EarningsView
        audience="teacher"
        choice={choice}
        todayIso={todayIso}
        basePath={ROUTES.teacherEarnings}
        part={part}
        parts={EARNINGS_PARTS}
        totals={earningsParts(result.sources, workbookLines)}
        places={result.sources}
        sources={shown}
        summary={summarizeEarnings(shown)}
        classLabels={classLabels}
        workbooks={workbookLines}
        methods={methods}
      />
    </div>
  );
}
