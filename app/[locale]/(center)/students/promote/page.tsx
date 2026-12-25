import { getLocale, getTranslations } from "next-intl/server";
import { History } from "lucide-react";

import { PromoteSelectors } from "@/app/[locale]/(center)/students/promote/promote-selectors";
import {
  PromotionPreview,
  type PreviewStudent,
} from "@/app/[locale]/(center)/students/promote/promotion-preview";
import { UndoPromotionButton } from "@/app/[locale]/(center)/students/promote/undo-promotion-button";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { catalogLabel, catalogLabelWithSelection } from "@/lib/catalog";
import { catalogGradeById } from "@/lib/db/account-study";
import { nextGrade } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { promotionActorNames, promotionPreview } from "@/lib/db/promotion";
import { scoped } from "@/lib/db/scoped";
import { formatDate } from "@/lib/format";
import { PROMOTION_UNDO_DAYS, isWithinUndoWindow } from "@/lib/promotion";
import { ROUTES } from "@/lib/routes";
import { localDisplayName, localPersonName, otherLanguageName } from "@/lib/person-name";

/**
 * Promote students (F4, docs/00 §4.1 item 4, docs/04 §11.23) — a bulk grade
 * promotion you can see before it happens, leave people out of, and undo.
 * `student.promote` (Manager baseline; Owner always). The preview is plain URL
 * state (`?from=`, and AA4's optional `?system=` — one education system only); the only writes are the confirm and the undo actions.
 * **Y7 (D-Y07):** the To grade is not chosen — it is the From grade's next
 * grade in the catalog order (`nextGrade`), shown read-only; a last grade, or
 * a next grade this branch does not offer, says so and previews nothing.
 * It moves this branch's grade on file for the ticked students and nothing
 * else — never enrolments, classes, sessions, money, other branches or a
 * student's own account grade.
 */
export default async function PromoteStudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; system?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "student.promote");

  const { from: fromParam, system: systemParam } = await searchParams;
  const db = scoped(ctx);
  const [t, tCommon, locale, grades, batches, latestOpen, systems] = await Promise.all([
    getTranslations("Students.promote"),
    getTranslations("Settings.common"),
    getLocale(),
    db.grades.list(),
    db.gradePromotions.recent(10),
    db.gradePromotions.latestOpen(),
    db.educationSystems.list(),
  ]);
  const system = systems.some((row) => row.id === systemParam) ? systemParam! : "";

  const label = (grade: (typeof grades)[number]) =>
    grade.active && grade.catalogActive ? grade.name : `${grade.name} · ${tCommon("inactive")}`;
  // From: any grade the branch holds students in (even one the platform has
  // since deactivated). To: the From grade's next grade, and only while it is
  // still on offer here (R8) — never chosen (Y7).
  const fromGrades = grades.map((grade) => ({ value: grade.id, label: label(grade) }));

  const from = grades.find((grade) => grade.id === fromParam);
  const next = from ? await nextGrade(prisma, from.id) : null;
  const nextHere = next ? grades.find((grade) => grade.id === next.id) : undefined;
  const nextOnOffer = Boolean(nextHere && nextHere.active && nextHere.catalogActive);
  const to = next && nextHere && nextOnOffer ? { value: next.id, label: nextHere.name } : null;
  // The next grade's name even where this branch does not offer it — its rename here, else the catalog's.
  const nextLabel = next ? (nextHere?.name ?? catalogLabel(locale, next)) : null;
  const ready = Boolean(from && to);

  const rows = ready ? await promotionPreview(prisma, ctx.center.id, from!.id, system || null) : [];
  // The account grade shown beside a student whose own account says otherwise
  // — this branch's rename when it offers that grade, the catalog name when not.
  const accountGradeIds = [...new Set(rows.map((row) => row.accountGradeId).filter((id): id is string => id !== null))];
  const accountGrades = new Map<string, string>();
  await Promise.all(
    accountGradeIds.map(async (id) => {
      const offered = grades.find((grade) => grade.id === id);
      if (offered) return void accountGrades.set(id, offered.name);
      const global = await catalogGradeById(prisma, id);
      if (global) accountGrades.set(id, catalogLabel(locale, global));
    }),
  );
  const students: PreviewStudent[] = rows.map((row) => ({
    id: row.id,
    code: row.studentCode,
    name: localDisplayName(row, row.user, locale),
    altName: otherLanguageName(localPersonName(row, row.user), locale),
    accountGrade: row.accountGradeId ? (accountGrades.get(row.accountGradeId) ?? null) : null,
    activeEnrollments: row.activeEnrollments,
  }));

  const actors = await promotionActorNames(
    prisma,
    batches.flatMap((batch) => [batch.createdBy, ...(batch.undoneBy ? [batch.undoneBy] : [])]),
    locale,
  );
  const now = new Date();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("description", { days: PROMOTION_UNDO_DAYS })}
        back={{ href: ROUTES.centerStudents, label: t("backToStudents") }}
      />

      <Card>
        <CardHeader>
          <CardTitle>{t("chooseTitle")}</CardTitle>
          <CardDescription>{t("chooseDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {grades.length < 2 ? (
            <FormMessage tone="info">{t("needsGrades")}</FormMessage>
          ) : (
            <PromoteSelectors
              from={from?.id ?? ""}
              toLabel={from ? nextLabel : null}
              fromGrades={fromGrades}
              system={system}
              systems={systems.map((row) => ({ value: row.id, label: row.name }))}
            />
          )}
          {from && !next ? <FormMessage tone="warning">{t("lastGrade", { from: from.name })}</FormMessage> : null}
          {from && next && !nextOnOffer ? (
            <FormMessage tone="warning">{t("nextNotOffered", { to: nextLabel ?? "" })}</FormMessage>
          ) : null}
        </CardContent>
      </Card>

      {ready ? (
        <ResultsRegion>
          <Card>
            <CardHeader>
              <CardTitle>{t("previewTitle", { from: from!.name, to: to!.label })}</CardTitle>
              <CardDescription>{t("previewDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              <PromotionPreview
                students={students}
                fromId={from!.id}
                toId={to!.value}
                fromLabel={from!.name}
                toLabel={to!.label}
                branchName={branchName(ctx.center, locale)}
              />
            </CardContent>
          </Card>
        </ResultsRegion>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("historyTitle")}</CardTitle>
          <CardDescription>{t("historyDescription", { days: PROMOTION_UNDO_DAYS })}</CardDescription>
        </CardHeader>
        <CardContent>
          {batches.length === 0 ? (
            <EmptyState compact icon={<History />} title={t("historyEmpty")} description={t("historyEmptyHint")} />
          ) : (
            <ul className="flex flex-col gap-2">
              {batches.map((batch) => {
                const fromName = catalogLabelWithSelection(locale, batch.fromGrade) ?? "";
                const toName = catalogLabelWithSelection(locale, batch.toGrade) ?? "";
                const undoable =
                  latestOpen?.id === batch.id && !batch.undoneAt && isWithinUndoWindow(batch.createdAt, now);
                return (
                  <li
                    key={batch.id}
                    className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <p className="text-sm font-medium break-words text-text-primary">
                        {t("historyRoute", { from: fromName, to: toName })}
                      </p>
                      <p className="text-xs text-text-secondary">
                        {t("historyMeta", {
                          date: formatDate(batch.createdAt, locale),
                          count: batch._count.items,
                          by: actors.get(batch.createdBy) ?? "—",
                        })}
                      </p>
                      {batch.undoneAt ? (
                        <p className="text-xs text-text-muted">
                          {t("historyUndone", {
                            date: formatDate(batch.undoneAt, locale),
                            by: (batch.undoneBy && actors.get(batch.undoneBy)) || "—",
                          })}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {batch.undoneAt ? <Badge variant="neutral">{t("statusUndone")}</Badge> : null}
                      {undoable ? (
                        <UndoPromotionButton batchId={batch.id} fromLabel={fromName} toLabel={toName} />
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
