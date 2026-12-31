import { Phone } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Ltr } from "@/components/shared/ltr";
import { ContactButton } from "@/components/student-contact/contact-button";
import { formatPhone } from "@/lib/phone";
import type { ContactPlaceInput } from "@/lib/validation/student-contact";

/**
 * A number from the teacher's **own copy** beside a student (ADD6, D-ADD6-10):
 * for the teacher, and for an assistant with `students.phones`. It says nothing
 * about the branch — not whether it has a number, nor whose student it is.
 */
export async function OwnPhone({ phone }: { phone: string | null | undefined }) {
  if (!phone) return null;
  const t = await getTranslations("OwnContact");
  return (
    <span className="inline-flex items-center gap-1 text-xs text-text-secondary" title={t("yours")}>
      <Phone className="size-3.5 shrink-0" aria-hidden />
      <span className="sr-only">{t("yours")}</span>
      <Ltr>{formatPhone(phone)}</Ltr>
    </span>
  );
}

/** …and Contact (ADD7, D-ADD7-11), also when only a parent's number is there. Nothing for a student the teacher keeps no number of. */
export function OwnContactButton({
  own,
  studentProfileId,
  name,
  place,
}: {
  own: { phone: string | null; parentPhone: string | null } | undefined;
  studentProfileId: string;
  name: string;
  place: ContactPlaceInput;
}) {
  if (!own?.phone && !own?.parentPhone) return null;
  return <ContactButton icon studentProfileId={studentProfileId} name={name} place={place} />;
}
