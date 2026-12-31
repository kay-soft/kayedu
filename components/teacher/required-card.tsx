import { DoorOpen } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { RequiredAtSession, RequiredCounts, RequiredStudent } from "@/lib/db/required-entry";
import { formatNumber } from "@/lib/format";
import { displayName } from "@/lib/person-name";

/**
 * ADD5 (D-ADD5-9) — **Required to enter**, on the session's page of its teacher
 * and their co-teacher assistant, before it starts and after: "Required: 18 of 24
 * did it", who did not, who was let in anyway and who was not. Whoever has no
 * KayEdu account is apart, and in no number (D-ADD5-5). Never on a branch page.
 */

/** "Required: 18 of 24 did it" — or that nobody here could do it. */
export async function requiredCountLine(counts: RequiredCounts): Promise<string> {
  const t = await getTranslations("RequiredEntry.card");
  const locale = await getLocale();
  return counts.of === 0 ? t("nobody") : t("count", { did: formatNumber(counts.did, locale), of: formatNumber(counts.of, locale) });
}

async function People({ title, people, titles }: { title: string; people: RequiredStudent[]; titles: boolean }) {
  if (people.length === 0) return null;
  const t = await getTranslations("RequiredEntry.card");
  const locale = await getLocale();
  const rows = people.map((person) => ({ person, name: displayName(person, locale) })).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-xs font-medium text-text-secondary">{title}</h4>
      <ul className="flex flex-col divide-y divide-border">
        {rows.map(({ person, name }) => (
          <li key={person.studentProfileId} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm">
            <div className="min-w-0">
              <p dir="auto" className="break-words text-text-primary">{name}</p>
              {titles && person.missing.length > 0 ? (
                <p className="text-xs break-words text-text-secondary">
                  {person.missing.map((item, index) => (
                    <span key={item.id}>
                      {index > 0 ? " · " : null}
                      <bdi>{item.title}</bdi>
                    </span>
                  ))}
                </p>
              ) : person.door && person.missing.length === 0 ? (
                <p className="text-xs text-text-secondary">{t("didItSince")}</p>
              ) : null}
            </div>
            {person.door ? (
              <Badge variant={person.door === "letIn" ? "neutral" : "warning"} className="shrink-0">
                {t(person.door)}
              </Badge>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The inside of the card, and of the assistant's folded row. */
export async function RequiredBody({ required }: { required: RequiredAtSession }) {
  const t = await getTranslations("RequiredEntry.card");
  const { items, students, counts } = required;
  // Whoever the door was asked about stays on the list, also when they did it since.
  const listed = students.filter((student) => !student.noAccount && (student.missing.length > 0 || student.door !== null));
  const noAccount = students.filter((student) => student.noAccount);
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-1">
        {items.map((item) => (
          <li key={item.id} className="text-sm break-words text-text-secondary">
            {t(`type.${item.type}`)} · <bdi className="text-text-primary">{item.title}</bdi>
          </li>
        ))}
      </ul>
      <p className="text-sm font-medium text-text-primary">{await requiredCountLine(counts)}</p>
      <People title={t("notDone")} people={listed} titles={items.length > 1} />
      <People title={t("noAccount")} people={noAccount} titles={false} />
    </div>
  );
}

export async function RequiredCard({ required }: { required: RequiredAtSession | null }) {
  if (!required) return null;
  const t = await getTranslations("RequiredEntry.card");
  return (
    <Card data-required-card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <DoorOpen className="size-4 shrink-0 text-text-muted" aria-hidden />
          {t("title")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <RequiredBody required={required} />
      </CardContent>
    </Card>
  );
}
