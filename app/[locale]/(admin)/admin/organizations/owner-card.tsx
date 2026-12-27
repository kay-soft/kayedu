import { getLocale, getTranslations } from "next-intl/server";

import { ChangeOwnerButton, OwnerLink } from "@/app/[locale]/(admin)/admin/organizations/change-owner";
import { FormMessage } from "@/components/shared/form-message";
import { Ltr } from "@/components/shared/ltr";
import { SoftLink } from "@/components/shared/soft-link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { branchName, type BilingualName } from "@/lib/branch-name";
import type { OrganizationOwnership, OwnerChangeView } from "@/lib/db/owner-change";
import { formatDateTime } from "@/lib/format";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";

/**
 * BUG4 (note 20): who owns this center, the change that waits with its link,
 * and the last ones with why they were made. Only KayEdu reads this page.
 */
export async function OwnerCard({
  organizationId,
  organizationName,
  branches,
  ownership,
}: {
  organizationId: string;
  organizationName: string;
  branches: ({ id: string } & BilingualName)[];
  ownership: OrganizationOwnership;
}) {
  const locale = await getLocale();
  const t = await getTranslations("AdminOrganizations.owner");
  const tRoles = await getTranslations("Roles");
  const { owners, founder, pending, closed, people } = ownership;
  const when = (date: Date) => formatDateTime(date, locale, DEFAULT_TIMEZONE);
  const person = (id: string | null) => displayName(id ? people.get(id) : null, locale) || t("unknownPerson");
  const branch = (id: string) => {
    const found = branches.find((row) => row.id === id);
    return found ? branchName(found, locale) : t("deletedBranch");
  };
  const list = (ids: readonly string[]) => new Intl.ListFormat(locale, { type: "conjunction" }).format(ids.map(branch));

  /** What was chosen for the Owner before, in one sentence. */
  const outcome = (change: OwnerChangeView): string | null => {
    if (!change.currentOwnerUserId || !change.outcome) return null;
    const name = person(change.currentOwnerUserId);
    return change.outcome === "OTHER_ROLE" && change.outcomeRole
      ? t("result.OTHER_ROLE", { name, role: tRoles(change.outcomeRole), branches: list(change.outcomeCenterIds) })
      : t(`result.${change.outcome === "REMOVED" ? "REMOVED" : "STAYS_OWNER"}`, { name });
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-5">
        {owners.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border">
            {owners.map((owner) => (
              <li key={owner.userId} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <p className="font-medium break-words text-text-primary">{displayName(owner.person, locale) || t("unknownPerson")}</p>
                  {owner.email ? (
                    <p className="text-sm break-all text-text-secondary">
                      <Ltr>{owner.email}</Ltr>
                    </p>
                  ) : null}
                  <p className="text-sm text-text-muted">{t("ownerAt", { branches: list(owner.centerIds) })}</p>
                </div>
                <SoftLink href={ROUTES.adminUser(owner.userId)} className="inline-flex min-h-11 items-center text-sm md:min-h-0">
                  {t("openUser")}
                </SoftLink>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="font-medium text-text-primary">{t("noOwner")}</p>
            {founder ? (
              <p className="text-sm break-words text-text-secondary">
                {t.rich(founder.expired ? "founderExpired" : "founderWaiting", {
                  email: () => <Ltr>{founder.email}</Ltr>,
                  date: when(founder.expiresAt),
                })}
              </p>
            ) : null}
          </div>
        )}

        {pending ? (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-text-primary">{t("waitingTitle")}</h3>
              <Badge variant={pending.link === "open" ? "warning" : "danger"}>{t(`link.${pending.link}`)}</Badge>
            </div>
            <p className="text-sm break-words text-text-primary">
              {t.rich("waitingFor", { email: () => <Ltr>{pending.newOwnerEmail}</Ltr> })}
            </p>
            {outcome(pending) ? <p className="text-sm break-words text-text-secondary">{outcome(pending)}</p> : null}
            <p className="text-sm break-words text-text-secondary">{t("reasonWas", { reason: pending.reason })}</p>
            <p className="text-xs text-text-muted">
              {t("startedBy", { name: person(pending.createdBy), date: when(pending.createdAt) })}
            </p>
            <OwnerLink
              organizationId={organizationId}
              ownerChangeId={pending.id}
              token={pending.token}
              state={pending.link}
              until={when(pending.expiresAt)}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {owners.length > 0 ? <FormMessage tone="info">{t("sameEmailHint")}</FormMessage> : null}
            <ChangeOwnerButton
              organizationId={organizationId}
              organizationName={organizationName}
              owners={owners.map((owner) => ({ id: owner.userId, name: displayName(owner.person, locale) || owner.email || t("unknownPerson") }))}
              branches={branches.map((row) => ({ id: row.id, name: branchName(row, locale) }))}
            />
          </div>
        )}

        {closed.length > 0 ? (
          <details className="rounded-xl border border-border">
            <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded-xl px-3 text-sm font-medium text-text-secondary">
              {t("earlier")}
            </summary>
            <ul className="flex flex-col divide-y divide-border border-t border-border px-3">
              {closed.map((change) => (
                <li key={change.id} className="flex flex-col gap-1 py-3 text-sm">
                  <p className="break-words text-text-primary">
                    {t.rich(change.status === "ACCEPTED" ? "wasAccepted" : "wasCancelled", {
                      email: () => <Ltr>{change.newOwnerEmail}</Ltr>,
                      date: when(change.acceptedAt ?? change.cancelledAt ?? change.createdAt),
                    })}
                  </p>
                  {change.status === "ACCEPTED" && outcome(change) ? <p className="break-words text-text-secondary">{outcome(change)}</p> : null}
                  <p className="break-words text-text-secondary">{t("reasonWas", { reason: change.reason })}</p>
                  <p className="text-xs text-text-muted">{t("startedBy", { name: person(change.createdBy), date: when(change.createdAt) })}</p>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}
