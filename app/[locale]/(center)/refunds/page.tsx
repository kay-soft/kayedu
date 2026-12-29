import { Undo2 } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { MethodRecord } from "@/components/center/change-method";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { offersMethodChange } from "@/lib/auth/method-correction";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { rowMethodsOf } from "@/lib/db/method-corrections";
import { scoped } from "@/lib/db/scoped";
import { formatDate, formatMoney } from "@/lib/format";
import { singleMethod } from "@/lib/method-correction";
import { centreTimeZone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";
import { localDisplayName } from "@/lib/person-name";

/**
 * The refunds ledger (spec §4.1 item 12): every payment marked `REFUNDED` at
 * this branch, most recent first. The write path is the Refund button on a
 * session's own roster (`app/[locale]/(center)/sessions/[id]/
 * session-roster.tsx`), at the point a refund is actually decided. BUG1B
 * (D-BUG1B): here only a method is corrected — the refund's, and the
 * refunded payment's, which its roster stops showing once the student pays
 * again.
 */
export default async function RefundsPage() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "payment.refund");
  const db = scoped(ctx);

  const t = await getTranslations("Refunds");
  const tPaidWith = await getTranslations("PaidWith");
  const tMethod = await getTranslations("MethodCorrection");
  const locale = await getLocale();
  const timeZone = centreTimeZone(ctx.settings);

  const [refunds, active] = await Promise.all([db.refunds.list(), db.paymentMethods.listActive()]);
  const methods = active.map(({ id, name }) => ({ id, name }));
  const floor = db.visibilityFloor;
  const [refundMethods, paymentMethods] = await Promise.all([
    rowMethodsOf(
      prisma,
      ctx.center.id,
      "refund",
      refunds.map((refund) => ({ id: refund.id, total: refund.amount, parts: singleMethod(refund) })),
      offersMethodChange(ctx, "refund"),
    ),
    rowMethodsOf(
      prisma,
      ctx.center.id,
      "payment",
      refunds.map(({ payment }) => ({
        id: payment.id,
        total: payment.amount,
        parts: singleMethod(payment),
        // A payment of a session older than the branch's window cannot be opened, so not corrected either.
        voided: payment.voided || (floor !== null && payment.session.date < floor),
      })),
      offersMethodChange(ctx, "payment"),
    ),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      <Card>
        <CardHeader>
          <CardTitle>{t("registerTitle")}</CardTitle>
          <CardDescription>{t("registerDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {refunds.length === 0 ? (
            <EmptyState
              icon={<Undo2 />}
              title={t("empty")}
              description={t("emptyHint")}
            />
          ) : (
            refunds.map((refund) => {
              const studentProfile = refund.payment.studentProfile;
              const studentName = localDisplayName(studentProfile, studentProfile.user, locale);
              return (
                <div
                  key={refund.id}
                  className="flex flex-col gap-1 rounded-xl border border-border p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-text-primary">
                      {studentName}
                    </p>
                    {/* Money is never coloured (§11.9), and red is the void
                        colour; the locale's own minus, never a glued hyphen. */}
                    <p className="text-sm font-medium whitespace-nowrap tabular-nums text-text-primary">
                      {formatMoney(-refund.amount, locale)}
                    </p>
                  </div>
                  <p className="text-xs text-text-secondary">
                    {sessionDisplayName(locale, refund.payment.session)}
                    {" · "}
                    {formatDate(refund.payment.session.date, locale)}
                  </p>
                  <p className="text-sm break-words text-text-secondary" dir="auto">{refund.reason}</p>
                  <p className="text-xs text-text-secondary">
                    {t("refundedOn", {
                      date: formatDate(refund.refundedAt, locale),
                      method: refund.methodLabelSnapshot ?? tPaidWith("notRecorded"),
                    })}
                  </p>
                  <MethodRecord
                    method={refundMethods.get(refund.id)!}
                    methods={methods}
                    about={[tMethod("kind.refund"), studentName].join(" · ")}
                    timeZone={timeZone}
                    buttonClassName="w-full sm:w-fit"
                  />
                  <p className="text-xs text-text-secondary">
                    {t("paymentMethod", { method: refund.payment.methodLabelSnapshot })}
                  </p>
                  <MethodRecord
                    method={paymentMethods.get(refund.payment.id)!}
                    methods={methods}
                    about={[tMethod("kind.payment"), studentName].join(" · ")}
                    timeZone={timeZone}
                    buttonClassName="w-full sm:w-fit"
                  />
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
