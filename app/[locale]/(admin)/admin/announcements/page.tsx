import type { Metadata } from "next";
import { Megaphone } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import {
  NewAnnouncementButton,
  UnpublishAnnouncementButton,
} from "@/app/[locale]/(admin)/admin/announcements/announcement-dialogs";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { announcementTextFor } from "@/lib/announcements";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { orgName } from "@/lib/branch-name";
import { listAnnouncements } from "@/lib/db/announcements";
import { prisma } from "@/lib/db/client";
import { PLATFORM_ORGANIZATION } from "@/lib/db/platform";
import { formatDateTime } from "@/lib/format";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { displayName } from "@/lib/person-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminAnnouncements");
  return { title: t("title") };
}

/**
 * **Announcements** (`/admin/announcements`, Y22, D-Y22): KayEdu tells people
 * things inside the app. New announcement (an audience, then one language or
 * both) publishes at once; nothing is sent — each person's bell works out on
 * read which published announcements since they signed up are theirs
 * (rule 12, no fan-out). Every announcement is listed newest first with its
 * audience and state, and Unpublish while it is live: an unread notice of it
 * disappears, a read one stays.
 */
export default async function AdminAnnouncementsPage() {
  const admin = await requirePlatformAdmin();
  const [locale, t, tAudience] = await Promise.all([
    getLocale(),
    getTranslations("AdminAnnouncements"),
    getTranslations("AdminAnnouncements.audiences"),
  ]);
  const [found, organizations] = await Promise.all([
    listAnnouncements(prisma, { actorUserId: admin.id }),
    prisma.organization.findMany({
      where: PLATFORM_ORGANIZATION,
      select: { id: true, name: true, nameEn: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 500,
    }),
  ]);
  const rows = found.ok ? found.rows : [];
  const when = (value: Date) => formatDateTime(value, locale, DEFAULT_TIMEZONE);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        action={
          <NewAnnouncementButton
            organizations={organizations.map((organization) => ({ id: organization.id, label: orgName(organization, locale) }))}
          />
        }
      />

      {rows.length === 0 ? (
        <EmptyState icon={<Megaphone />} tone="info" title={t("empty.title")} description={t("empty.description")} />
      ) : (
        // Y23 (D-Y23): two across from xl — an announcement is a title and a paragraph.
        <ul className="grid items-start gap-4 xl:grid-cols-2">
          {rows.map((row) => {
            const text = announcementTextFor(locale, row);
            const live = row.unpublishedAt === null;
            const languages = [row.titleAr ? t("languages.ar") : null, row.titleEn ? t("languages.en") : null].filter(Boolean).join(" · ");
            return (
              <li key={row.id} className="min-w-0">
                <Card>
                  <CardContent className="flex flex-col gap-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                      <div className="flex min-w-0 flex-col gap-1 sm:flex-1">
                        <h2 lang={text.lang} dir={text.lang === "ar" ? "rtl" : "ltr"} className="text-start text-base font-semibold break-words text-text-primary">
                          {text.title}
                        </h2>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={live ? "success" : "neutral"}>{live ? t("status.published") : t("status.unpublished")}</Badge>
                          <Badge variant="info">
                            {row.audience === "ORGANIZATION" && row.organization
                              ? t("audienceOrganization", { name: orgName(row.organization, locale) })
                              : tAudience(row.audience)}
                          </Badge>
                          <span className="text-xs text-text-muted">{languages}</span>
                        </div>
                      </div>
                      {live ? <UnpublishAnnouncementButton announcementId={row.id} title={text.title} /> : null}
                    </div>
                    <p lang={text.lang} dir={text.lang === "ar" ? "rtl" : "ltr"} className="text-start text-sm whitespace-pre-line break-words text-text-secondary">
                      {text.body}
                    </p>
                    <div className="flex flex-col gap-0.5 text-xs text-text-muted">
                      <span>{t("publishedBy", { name: displayName(row.publishedBy, locale), date: when(row.publishedAt) })}</span>
                      {row.unpublishedAt ? (
                        <span>
                          {t("unpublishedBy", {
                            name: row.unpublishedBy ? displayName(row.unpublishedBy, locale) : t("unknown"),
                            date: when(row.unpublishedAt),
                          })}
                        </span>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
