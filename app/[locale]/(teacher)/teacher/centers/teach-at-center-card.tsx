"use client";

import { BookOpen, CalendarPlus } from "lucide-react";
import { useTranslations } from "next-intl";

import { ClassRequestDialog } from "@/app/[locale]/(teacher)/teacher/classes/class-request-form";
import { SessionRequestDialog } from "@/app/[locale]/(teacher)/teacher/sessions/session-request-form";
import type { TermOption } from "@/components/center/class-period-fields";
import type { RequestContact } from "@/components/teacher/request-contact-fields";
import { RowActions } from "@/components/shared/action-bar";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { LinkButton } from "@/components/shared/link-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import { ROUTES } from "@/lib/routes";

export type DirectoryBranch = {
  id: string;
  name: string;
  logoUrl: string | null;
  themeColor: string;
  member: boolean;
  trusted: boolean;
  canRequest: boolean;
  terms: TermOption[];
  /** AA5 — the branch's today, the earliest day a request may name. */
  todayIso: string;
};

/**
 * One branch in the centre directory (M15; every teacher since Y9, D-Y09).
 *
 * - **A branch they teach at** is marked "You teach here"; its requests are
 *   made from Classes and Sessions (their own picks and classes), so the card
 *   links there — or says the branch has switched their requests off.
 * - **Any other branch open to requests** offers "Request a class" and
 *   "Request a session" — the full forms, each in its own pop-up (BUG5, note 32:
 *   the card keeps its size), with the teacher's contact. What was typed
 *   survives a language or theme switch. Approving one makes them this
 *   branch's teacher.
 * - **A branch that takes no requests from them** (off, or blocked) says so,
 *   in one neutral sentence that does not tell the two apart.
 */
export function TeachAtCenterCard({
  branch,
  catalog,
  defaultSubjectId,
  contact,
}: {
  branch: DirectoryBranch;
  /** The global catalog (U3) — a non-member reads no branch's picks. */
  catalog: CatalogPickerData;
  /** AA4 (T35) */
  defaultSubjectId: string | null;
  contact: RequestContact;
}) {
  const t = useTranslations("TeacherCenters");
  const tCommon = useTranslations("Settings.common");

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-3">
        <BrandAvatar name={branch.name} logoUrl={branch.logoUrl} themeColor={branch.themeColor} size="lg" />
        <div className="flex min-w-0 flex-col gap-1">
          <CardTitle className="text-base break-words">{branch.name}</CardTitle>
          {branch.member ? (
            <Badge variant="success" className="w-fit">
              {t("memberBadge")}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="@container flex flex-col gap-3">
        {branch.member ? (
          branch.trusted ? (
            <>
              <p className="text-sm text-text-secondary">{t("memberHint")}</p>
              <RowActions className="sm:grid sm:grid-cols-1 @min-[16.5rem]:grid-cols-2">
                <LinkButton href={ROUTES.teacherClasses} variant="outline" className="w-full px-2">
                  <BookOpen className="size-4" aria-hidden />
                  {t("requestClass")}
                </LinkButton>
                <LinkButton href={ROUTES.teacherSessions} variant="outline" className="w-full px-2">
                  <CalendarPlus className="size-4" aria-hidden />
                  {t("requestSession")}
                </LinkButton>
              </RowActions>
            </>
          ) : (
            <p className="text-sm text-text-secondary">{t("notTrusted")}</p>
          )
        ) : !branch.canRequest ? (
          <p className="text-sm text-text-secondary">{t("closed")}</p>
        ) : (
          <>
            <p className="text-sm text-text-secondary">{t("requestHint")}</p>
            <RowActions className="sm:grid sm:grid-cols-1 @min-[16.5rem]:grid-cols-2">
              <ClassRequestDialog
                draft={`request-class-${branch.id}`}
                label={t("requestClass")}
                title={t("classTitle", { center: branch.name })}
                description={t("requestHint")}
                cancelLabel={tCommon("cancel")}
                trigger={(openDialog) => (
                  <Button type="button" variant="outline" className="h-11 w-full border-dashed px-2" onClick={openDialog}>
                    <BookOpen className="size-4" aria-hidden />
                    {t("requestClass")}
                  </Button>
                )}
                branches={[{ id: branch.id, name: branch.name, member: false, catalog, terms: branch.terms, todayIso: branch.todayIso }]}
                defaultSubjectId={defaultSubjectId}
                contact={contact}
              />
              <SessionRequestDialog
                draft={`request-session-${branch.id}`}
                label={t("requestSession")}
                title={t("sessionTitle", { center: branch.name })}
                description={t("requestHint")}
                cancelLabel={tCommon("cancel")}
                trigger={(openDialog) => (
                  <Button type="button" variant="outline" className="h-11 w-full border-dashed px-2" onClick={openDialog}>
                    <CalendarPlus className="size-4" aria-hidden />
                    {t("requestSession")}
                  </Button>
                )}
                branches={[{ id: branch.id, name: branch.name, member: false, classes: [], catalog, todayIso: branch.todayIso }]}
                defaultSubjectId={defaultSubjectId}
                contact={contact}
              />
            </RowActions>
          </>
        )}
      </CardContent>
    </Card>
  );
}
