import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";

import { DetailRow } from "@/components/shared/field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { OwnContact } from "@/lib/db/private-contacts";
import { displayName } from "@/lib/person-name";

/**
 * **Your contact details** (ADD6, D-ADD6-10): the teacher's own copy for one
 * student. Nothing here comes from the branch's record, and the card does not
 * say whether the student is private there.
 */
export async function OwnContactCard({ contact, action }: { contact: OwnContact | null; action?: ReactNode }) {
  if (!contact) return null;
  const [t, locale] = await Promise.all([getTranslations("OwnContact"), getLocale()]);
  const parent = contact.parentFirstName
    ? displayName({ firstName: contact.parentFirstName, lastName: contact.parentLastName ?? "", firstNameAr: contact.parentFirstNameAr, lastNameAr: contact.parentLastNameAr }, locale)
    : null;
  const rows = [
    { key: "phone", value: contact.phone, phone: true },
    { key: "altPhone", value: contact.altPhone, phone: true },
    { key: "email", value: contact.email, ltr: true },
    { key: "parent", value: parent },
    { key: "parentPhone", value: contact.parentPhone, phone: true },
    { key: "parentAltPhone", value: contact.parentAltPhone, phone: true },
  ] as const;
  const known = rows.filter((row) => row.value);
  if (known.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-1 text-sm">
        {known.map(({ key, ...row }) => (
          <DetailRow key={key} label={t(key)} {...row} />
        ))}
        {action ? <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">{action}</div> : null}
      </CardContent>
    </Card>
  );
}
