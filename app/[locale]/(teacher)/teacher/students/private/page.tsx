import type { Metadata } from "next";
import { SearchX, ShieldUser } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { searchOwnStudentsAction } from "@/app/[locale]/(teacher)/teacher/students/private/search-action";
import { OwnContactFilters } from "@/app/[locale]/(teacher)/teacher/students/private/own-contact-filters";
import { Pagination } from "@/components/center/pagination";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { ContactKayEduLink } from "@/components/shared/contact-kayedu-link";
import { EmptyState } from "@/components/shared/empty-state";
import { DetailRow } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { ContactButton } from "@/components/student-contact/contact-button";
import { DeleteOwnContactButton, DownloadOwnContactsButton, EditOwnContactButton } from "@/components/teacher/own-contact-controls";
import { TellStudentsCard } from "@/components/teacher/tell-students-card";
import { Card, CardContent } from "@/components/ui/card";
import { isPremium } from "@/lib/auth/premium";
import { teacherActionScope } from "@/lib/auth/teacher-scope";
import { requireTeacherUser } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { ownStudentsToTell } from "@/lib/db/private-contact-card";
import { ownClassChoices, ownStudentsPage, type OwnStudentRow } from "@/lib/db/private-contact-list";
import { ownContactPlaces, type OwnContact } from "@/lib/db/private-contacts";
import { scoped } from "@/lib/db/scoped";
import { Link } from "@/lib/i18n/navigation";
import { displayName } from "@/lib/person-name";
import { DEFAULT_PREMIUM_PLAN } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName } from "@/lib/session-label";
import { DEFAULT_PAGE_SIZE, parsePageParam } from "@/lib/validation/people";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("OwnStudents");
  return { title: t("title") };
}

const contactOf = (row: OwnStudentRow): OwnContact => ({
  firstName: row.firstName,
  lastName: row.lastName,
  firstNameAr: row.firstNameAr,
  lastNameAr: row.lastNameAr,
  phone: row.phone,
  altPhone: row.altPhone,
  email: row.email,
  parentFirstName: row.parentFirstName,
  parentLastName: row.parentLastName,
  parentFirstNameAr: row.parentFirstNameAr,
  parentLastNameAr: row.parentLastNameAr,
  parentPhone: row.parentPhone,
  parentAltPhone: row.parentAltPhone,
});

/**
 * **My private students** (ADD7, D-ADD7-20; docs/04 §31.6): the teacher's own copies,
 * from every branch, wherever they teach now. It stays theirs when the branch no longer
 * lets them bring students, when they leave, and when the branch deletes the student
 * (then the contact alone is left).
 *
 * Every row reads the same, whether or not the student is the center's own by now: the
 * page says once, for all of them, that a branch may have a number of its own.
 *
 * `?tell=<session>` is where the notice of a cancelled or moved session leads: whom of
 * them to tell, on top.
 */
export default async function OwnStudentsListPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ user }, scope, params, locale, t] = await Promise.all([requireTeacherUser(), teacherActionScope(), searchParams, getLocale(), getTranslations("OwnStudents")]);
  const tOwn = await getTranslations("OwnContact");
  const contexts = scope?.contexts ?? [];
  const query = (params.q ?? "").trim();
  const page = parsePageParam(params.page);

  const [places, choices] = await Promise.all([
    ownContactPlaces(prisma, user.id),
    ownClassChoices(prisma, { teacherUserId: user.id, teachesAt: contexts.map((ctx) => ctx.center.id), locale }),
  ]);
  const names = new Map(
    (await prisma.center.findMany({ where: { id: { in: places.centerIds } }, select: { id: true, name: true, nameEn: true } })).map((row) => [row.id, branchName(row, locale)]),
  );
  const branches = [
    ...[...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, locale)),
    ...(places.gone ? [{ value: "none", label: t("filters.none") }] : []),
  ];
  const branch = branches.some((option) => option.value === params.branch) ? params.branch! : "";
  const classId = choices.some((choice) => choice.id === params.class) ? params.class! : "";

  const teachesAt = contexts.map((ctx) => ctx.center.id);
  const [{ total, rows }, tells] = await Promise.all([
    ownStudentsPage(prisma, {
      teacherUserId: user.id,
      teachesAt,
      locale,
      filter: { query, centerId: branch || null, classGroupId: classId || null },
      skip: (page - 1) * DEFAULT_PAGE_SIZE,
      take: DEFAULT_PAGE_SIZE,
    }),
    params.tell
      ? Promise.all(
          contexts.map(async (ctx) => {
            const [tell, session] = await Promise.all([
              ownStudentsToTell(prisma, { viewer: { teacherUserId: user.id }, centerId: ctx.center.id, sessionId: params.tell!, locale }),
              scoped(ctx).sessions.findDetailById(params.tell!),
            ]);
            return tell && session ? { tell, session: `${sessionDisplayName(locale, session)} · ${branchName(ctx.center, locale)}` } : null;
          }),
        )
      : [],
  ]);
  const premium = isPremium(user);
  const anybody = places.centerIds.length > 0 || places.gone;
  const listHref = (state: { filters: boolean; page?: number }) => {
    const next = new URLSearchParams();
    if (query) next.set("q", query);
    if (state.filters && branch) next.set("branch", branch);
    if (state.filters && classId) next.set("class", classId);
    if (state.page && state.page > 1) next.set("page", String(state.page));
    const text = next.toString();
    return text ? `${ROUTES.teacherPrivateStudents()}?${text}` : ROUTES.teacherPrivateStudents();
  };
  const facts = (row: OwnStudentRow) => {
    const parent = row.parentFirstName
      ? displayName({ firstName: row.parentFirstName, lastName: row.parentLastName ?? "", firstNameAr: row.parentFirstNameAr, lastNameAr: row.parentLastNameAr }, locale)
      : null;
    return (
      [
        { key: "phone", value: row.phone, phone: true },
        { key: "altPhone", value: row.altPhone, phone: true },
        { key: "email", value: row.email, ltr: true },
        { key: "parent", value: parent },
        { key: "parentPhone", value: row.parentPhone, phone: true },
        { key: "parentAltPhone", value: row.parentAltPhone, phone: true },
      ] as const
    ).filter((fact) => fact.value);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        back={contexts.length > 0 ? { href: ROUTES.teacherStudents, label: t("back") } : { href: ROUTES.teacherCenters, label: t("backToBranches") }}
        action={anybody ? <DownloadOwnContactsButton /> : undefined}
      />
      {tells.map((entry) =>
        entry ? <TellStudentsCard key={entry.tell.sessionId} tell={entry.tell} session={entry.session} studentHref={ROUTES.teacherStudent} /> : null,
      )}
      <p className="max-w-3xl text-sm text-text-secondary">{t("about")}</p>
      {anybody && !premium ? (
        <FormMessage tone="warning">
          {t("hold")} <ContactKayEduLink plan={DEFAULT_PREMIUM_PLAN} plans />
        </FormMessage>
      ) : null}

      <Card>
        <CardContent className="flex flex-col gap-4">
          {anybody ? (
            <>
              <TypeAheadSearch
                value={query}
                label={t("searchLabel")}
                placeholder={t("searchPlaceholder")}
                submitLabel={t("searchSubmit")}
                keep={{ branch: branch || undefined, class: classId || undefined }}
                search={searchOwnStudentsAction}
              />
              <OwnContactFilters
                branch={branch}
                branches={branches}
                classId={classId}
                classes={choices.map((choice) => ({ value: choice.id, label: branches.length > 1 ? `${choice.name} · ${names.get(choice.centerId) ?? ""}` : choice.name }))}
                resetHref={listHref({ filters: false })}
              />
            </>
          ) : null}
          <ResultsRegion className="flex flex-col gap-4">
            {rows.length === 0 ? (
              anybody ? (
                <EmptyState icon={<SearchX />} tone="warning" title={t("noMatches")} description={t("noMatchesHint")} />
              ) : (
                <EmptyState icon={<ShieldUser />} title={t("empty")} description={t("emptyHint")} />
              )
            ) : (
              <ul className="grid gap-3 lg:grid-cols-2 3xl:grid-cols-3">
                {rows.map((row) => {
                  const name = displayName(row, locale);
                  return (
                    <li key={row.id} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border p-3 sm:p-4">
                      <div className="min-w-0">
                        <h2 dir="auto" className="text-sm font-medium break-words text-text-primary">
                          {row.classes.length > 0 ? (
                            <Link href={ROUTES.teacherStudent(row.studentProfileId!)} className="underline-offset-4 hover:underline">
                              {name}
                            </Link>
                          ) : (
                            name
                          )}
                        </h2>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-text-muted">
                          {row.branch ? <span className="font-medium text-text-secondary">{branchName(row.branch, locale)}</span> : <span>{t("gone")}</span>}
                          {row.studentCode ? <span dir="ltr">{row.studentCode}</span> : null}
                          {row.classes.map((entry) => (
                            <span key={entry.id}>{entry.name}</span>
                          ))}
                        </p>
                      </div>
                      <div className="flex flex-col gap-1 text-sm">
                        {facts(row).map(({ key, ...fact }) => (
                          <DetailRow key={key} label={tOwn(key)} {...fact} />
                        ))}
                      </div>
                      <div className="mt-auto flex flex-wrap items-center gap-2">
                        <ContactButton studentProfileId={row.id} name={name} />
                        {premium ? <EditOwnContactButton contactId={row.id} name={name} contact={contactOf(row)} /> : null}
                        <DeleteOwnContactButton contactId={row.id} name={name} gone={row.studentProfileId === null} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <Pagination page={page} pageSize={DEFAULT_PAGE_SIZE} total={total} buildHref={(target) => listHref({ filters: true, page: target })} />
          </ResultsRegion>
        </CardContent>
      </Card>
    </div>
  );
}
