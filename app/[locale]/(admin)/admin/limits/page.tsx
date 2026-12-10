import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { EditLimitButton, ResetLimitButton } from "@/app/[locale]/(admin)/admin/limits/limit-dialogs";
import { ListHeader } from "@/components/shared/list-header";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { listPlatformLimits, type PlatformLimitRow } from "@/lib/db/platform-limits";
import { formatDateTime, formatNumber } from "@/lib/format";
import { LIMIT_GROUPS, LIMITS, type LimitKey } from "@/lib/limits";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminLimits");
  return { title: t("title") };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A window as the unit a person would say: days, else hours, else minutes. */
function windowParts(windowMs: number): { unit: "days" | "hours" | "minutes"; count: number } {
  if (windowMs % DAY === 0) return { unit: "days", count: windowMs / DAY };
  if (windowMs % HOUR === 0) return { unit: "hours", count: windowMs / HOUR };
  return { unit: "minutes", count: Math.round(windowMs / MINUTE) };
}

/**
 * **Limits** (`/admin/limits`, Z11 — D-Z11): every rate limit and count cap
 * in the registry (`lib/limits.ts`), grouped, each with what it counts, the
 * value in force, the default and the allowed range. **Edit** sets a value
 * inside the range; **Reset to default** removes the override. Both go
 * through `lib/db/platform-limits.ts` (admin re-checked, range re-checked,
 * `platform.limits.update` audited). The security-floor limits carry a
 * badge: their max keeps them on. Platform admin only.
 */
export default async function AdminLimitsPage() {
  const admin = await requirePlatformAdmin();
  const [locale, t] = await Promise.all([getLocale(), getTranslations("AdminLimits")]);
  const found = await listPlatformLimits(prisma, { actorUserId: admin.id });
  const rows = found.ok ? found.rows : [];
  const byKey = new Map<LimitKey, PlatformLimitRow>(rows.map((row) => [row.key, row]));
  const n = (value: number) => formatNumber(value, locale);

  const counts = (key: LimitKey) => {
    const definition = LIMITS[key];
    if (definition.windowMs === null) return t("counts.cap");
    const { unit, count } = windowParts(definition.windowMs);
    return t("counts.rate", { per: t(`per.${definition.per}`), window: t(`window.${unit}`, { count }) });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      {LIMIT_GROUPS.map((group) => {
        const keys = (Object.keys(LIMITS) as LimitKey[]).filter((key) => LIMITS[key].group === group);
        return (
          <Card key={group}>
            <CardHeader>
              <CardTitle>{t(`groups.${group}.title`)}</CardTitle>
              <CardDescription>{t(`groups.${group}.description`)}</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-3 md:gap-0">
                <ListHeader>
                  <span className="min-w-0 flex-1">{t("columns.limit")}</span>
                  <span className="w-24 shrink-0 text-end">{t("columns.value")}</span>
                  <span className="w-24 shrink-0 text-end">{t("columns.default")}</span>
                  <span className="w-28 shrink-0 text-end">{t("columns.range")}</span>
                  <span className="w-60 shrink-0 text-end">{t("columns.actions")}</span>
                </ListHeader>
                {keys.map((key) => {
                  const definition = LIMITS[key];
                  const row = byKey.get(key);
                  const value = row?.value ?? definition.default;
                  const isDefault = row?.isDefault ?? true;
                  const label = t(`items.${key}`);
                  return (
                    <li
                      key={key}
                      className="grid grid-cols-3 gap-x-4 gap-y-2 rounded-xl border border-border p-3 md:flex md:items-center md:gap-4 md:rounded-none md:border-0 md:border-b md:px-2 md:py-3"
                    >
                      <div className="col-span-3 flex min-w-0 flex-col gap-0.5 md:flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-semibold text-text-primary md:text-sm md:font-medium">{label}</span>
                          {isDefault ? null : <Badge variant="info">{t("changed")}</Badge>}
                          {definition.floor ? (
                            <Badge variant="neutral">
                              <ShieldCheck className="size-3.5" aria-hidden />
                              {t("floor")}
                            </Badge>
                          ) : null}
                        </span>
                        <span className="text-sm text-text-secondary">{counts(key)}</span>
                        {row?.updatedAt ? (
                          <span className="text-xs text-text-muted">{t("updatedAt", { when: formatDateTime(row.updatedAt, locale, DEFAULT_TIMEZONE) })}</span>
                        ) : null}
                      </div>
                      <div className="flex min-w-0 flex-col md:w-24 md:shrink-0 md:text-end">
                        <span className="text-xs text-text-secondary md:sr-only">{t("columns.value")}</span>
                        <span className="text-base font-semibold text-text-primary tabular-nums md:text-sm">{n(value)}</span>
                      </div>
                      <div className="flex min-w-0 flex-col md:w-24 md:shrink-0 md:text-end">
                        <span className="text-xs text-text-secondary md:sr-only">{t("columns.default")}</span>
                        <span className="text-sm text-text-primary tabular-nums">{n(definition.default)}</span>
                      </div>
                      <div className="flex min-w-0 flex-col md:w-28 md:shrink-0 md:text-end">
                        <span className="text-xs text-text-secondary md:sr-only">{t("columns.range")}</span>
                        <span className="text-sm text-text-primary tabular-nums">{t("range", { min: n(definition.min), max: n(definition.max) })}</span>
                      </div>
                      <div className="col-span-3 flex flex-col gap-2 sm:flex-row md:w-60 md:shrink-0 md:justify-end">
                        <EditLimitButton
                          limitKey={key}
                          label={label}
                          value={value}
                          defaultValue={definition.default}
                          min={definition.min}
                          max={definition.max}
                          floor={definition.floor}
                        />
                        {isDefault ? null : <ResetLimitButton limitKey={key} label={label} value={value} defaultValue={definition.default} />}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
