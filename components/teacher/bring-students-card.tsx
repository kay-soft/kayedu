import { ShieldUser } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { withdrawRequestAction } from "@/app/[locale]/(teacher)/teacher/classes/schedule-request-actions";
import { ContactKayEduLink } from "@/components/shared/contact-kayedu-link";
import { AskToBringButton, StopBringingButton } from "@/components/teacher/bring-students-buttons";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BranchBringStanding } from "@/lib/db/private-right";
import { formatDate } from "@/lib/format";
import { DEFAULT_PREMIUM_PLAN } from "@/lib/plans";

/**
 * **Bring my own students** on the teacher's Branches page (ADD6, D-ADD6-2;
 * docs/04 §31.1): what it is, and where they stand at each branch they teach at
 * — ask, waiting, allowed, on hold, or not taking requests. Without premium it
 * says what it is and how to get it; nothing can be sent.
 */
export async function BringStudentsCard({ standings, branchNames, premium }: { standings: BranchBringStanding[]; branchNames: ReadonlyMap<string, string>; premium: boolean }) {
  if (standings.length === 0) return null;
  const [t, locale] = await Promise.all([getTranslations("BringStudents"), getLocale()]);
  const rows = standings
    .map((standing) => ({ ...standing, name: branchNames.get(standing.centerId) ?? "" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  // Without premium only the branches that already said yes are worth a row.
  const shown = premium ? rows : rows.filter((row) => row.state !== "off" || row.request);
  return (
    <Card id="bring-students">
      <CardHeader>
        <CardTitle as="h2" className="flex flex-wrap items-center gap-2">
          <ShieldUser className="size-5 shrink-0 text-brand" aria-hidden />
          <span>{t("title")}</span>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-text-secondary">
          <li>{t("points.branch")}</li>
          <li>{t("points.you")}</li>
          <li>{t("points.own")}</li>
          <li>{t("points.sees")}</li>
          <li>{t("points.once")}</li>
        </ul>
        {premium ? null : (
          <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface-subtle p-4">
            <p className="text-sm font-medium text-text-primary">{t("premiumOnly")}</p>
            <ContactKayEduLink plan={DEFAULT_PREMIUM_PLAN} plans />
          </div>
        )}
        {shown.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {shown.map((row) => (
              <li key={row.centerId} className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                    <span className="min-w-0 break-words">{row.name}</span>
                    {row.state === "on" ? (
                      <Badge variant="success">{t("state.on")}</Badge>
                    ) : row.state === "hold" ? (
                      <Badge variant="warning">{t("state.hold")}</Badge>
                    ) : row.request ? (
                      <Badge variant="warning">{t("state.waiting")}</Badge>
                    ) : null}
                  </p>
                  <p className="mt-1 text-xs text-text-secondary">
                    {row.state === "on"
                      ? t("hint.on")
                      : row.state === "hold"
                        ? t("hint.hold")
                        : row.request
                          ? t("hint.waiting", { date: formatDate(row.request.createdAt, locale) })
                          : row.canAsk
                            ? t("hint.off")
                            : t("hint.closed")}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                  {row.state !== "off" ? (
                    <StopBringingButton centerId={row.centerId} branch={row.name} />
                  ) : row.request ? (
                    <WithdrawRequestButton id={row.request.id} centerId={row.centerId} action={withdrawRequestAction} />
                  ) : row.canAsk && premium ? (
                    <AskToBringButton centerId={row.centerId} branch={row.name} />
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
