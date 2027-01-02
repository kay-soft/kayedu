"use client";

import { ChevronRight, Search, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { PrivateStudentBadge } from "@/components/center/private-student";
import { EmptyState } from "@/components/shared/empty-state";
import { Ltr } from "@/components/shared/ltr";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import type { DeskPeople, DeskPerson } from "@/lib/db/reception";
import { formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { matchesPerson } from "@/lib/search";

/** What one row holds besides its name; the same for a button and a link. */
function PersonFacts({ person }: { person: DeskPerson }) {
  const t = useTranslations("Reception.people");
  const tAttendance = useTranslations("Sessions.attendance");
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium break-words text-text-primary">{person.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-secondary">
          <Ltr>{person.code}</Ltr>
          {person.as === "enrolled" ? null : <Badge variant="info">{t(person.as)}</Badge>}
          {person.privateOf ? <PrivateStudentBadge teachers={person.privateOf} /> : null}
        </span>
        {person.notLetIn ? <NotLetInNote type={person.notLetIn} /> : null}
      </span>
      {person.arrived ? (
        <Badge variant={person.arrived === "LATE" ? "warning" : "success"}>{tAttendance(person.arrived)}</Badge>
      ) : null}
      <ChevronRight className="size-4 shrink-0 text-text-muted rtl:rotate-180" aria-hidden />
    </>
  );
}

const ROW =
  "flex min-h-12 w-full items-center gap-3 rounded-lg border border-border px-3 py-2 text-start transition-ui focus-ring hover:border-border-strong hover:bg-surface-hover active:bg-surface-active";

/**
 * UP2 (D-UP2-1, docs/04 §14.5) — the class list at the desk: who the session is
 * for, not arrived first. A press on a row only asks for that student
 * (`onPick`): the confirm panel a scan opens is the one way to take attendance
 * and money. Whoever is in is at the end and opens on the session's own page.
 * It reads the page's rows; nothing here asks the server.
 */
export function DeskPeopleList({
  sessionId,
  list,
  filter,
  onFilter,
  onPick,
  onSubmitFilter,
}: {
  sessionId: string;
  list: DeskPeople;
  filter: string;
  onFilter: (value: string) => void;
  onPick: (studentProfileId: string) => void;
  /** Enter in the filter when it does not name exactly one person here: a card scanned into it. */
  onSubmitFilter: (value: string) => void;
}) {
  const t = useTranslations("Reception.people");
  const locale = useLocale();
  const shown = list.people.filter((person) =>
    matchesPerson(filter, { names: [person.name, person.altName], codes: [person.code] }),
  );
  const waiting = shown.filter((person) => person.arrived === null);
  const arrived = shown.filter((person) => person.arrived !== null);
  const number = (value: number) => formatNumber(value, locale);

  return (
    <section aria-labelledby="desk-people-title" className="flex flex-col gap-3 border-t border-border-subtle pt-4" data-desk-people>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="desk-people-title" className="text-sm font-semibold text-text-primary">
          {t("title")}
        </h3>
        <p role="status" className="text-sm font-medium tabular-nums text-text-primary">
          {t("arrivedOf", { arrived: number(list.arrived), total: number(list.people.length) })}
        </p>
      </div>
      {list.fastNames > 0 ? (
        <p className="text-xs text-text-secondary">{t("fastNames", { count: list.fastNames })}</p>
      ) : null}

      {list.people.length === 0 ? (
        <EmptyState compact icon={<Users />} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-text-muted" aria-hidden />
            <Input
              type="search"
              value={filter}
              onChange={(event) => onFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || filter.trim() === "") return;
                event.preventDefault();
                if (waiting.length === 1 && arrived.length === 0) onPick(waiting[0].studentProfileId);
                else onSubmitFilter(filter);
              }}
              aria-label={t("filter")}
              placeholder={t("filter")}
              autoComplete="off"
              className="ps-9"
            />
          </div>

          {shown.length === 0 ? (
            <p role="status" className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-sm text-text-secondary">
              {t("noMatches")}
            </p>
          ) : (
            <div className="scrollbar-neutral -m-1 flex max-h-[60dvh] flex-col gap-4 overflow-y-auto overscroll-contain p-1 short:max-h-none">
              {waiting.length > 0 ? (
                <ul aria-label={t("waiting", { count: waiting.length })} className="flex flex-col gap-2">
                  {waiting.map((person) => (
                    <li key={person.studentProfileId}>
                      <button type="button" className={ROW} onClick={() => onPick(person.studentProfileId)}>
                        <PersonFacts person={person} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {arrived.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-medium text-text-secondary">{t("arrived", { count: arrived.length })}</p>
                  <ul aria-label={t("arrived", { count: arrived.length })} className="flex flex-col gap-2">
                    {arrived.map((person) => (
                      <li key={person.studentProfileId}>
                        <Link href={`${ROUTES.centerSession(sessionId)}#student-${person.studentProfileId}`} className={ROW}>
                          <PersonFacts person={person} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}
        </>
      )}
    </section>
  );
}
