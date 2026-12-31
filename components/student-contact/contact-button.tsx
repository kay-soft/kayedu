"use client";

import { MessageCircle, PhoneOutgoing } from "lucide-react";
import { useTranslations } from "next-intl";

import { useContactWindow } from "@/components/student-contact/contact-window";
import { Button } from "@/components/ui/button";
import type { ContactPlaceInput } from "@/lib/validation/student-contact";
import { cn } from "@/lib/utils";

/**
 * **Contact**, the same button everywhere (ADD3, D-ADD3-6). It holds an id and a
 * name, never a number. A page draws it only for people who may see that phone
 * today (`student.manage` at a branch; the owner of a private workspace), and the
 * action it asks checks that again.
 */
export function ContactButton({
  studentProfileId,
  name,
  place = { kind: "student" },
  icon = false,
  label,
  className,
}: {
  studentProfileId: string;
  name: string;
  /** Where it is pressed from: it decides which messages are ready. */
  place?: ContactPlaceInput;
  /** Only the icon, in a dense row. */
  icon?: boolean;
  /** Its own words where it does one thing: "Send on WhatsApp" under a report (ADD4). */
  label?: string;
  className?: string;
}) {
  const t = useTranslations("ContactWindow");
  const contact = useContactWindow();
  if (!contact) return null;
  return (
    <Button
      type="button"
      variant={icon ? "ghost" : "outline"}
      aria-haspopup="dialog"
      aria-label={label ? undefined : t("buttonFor", { name })}
      title={icon ? t("buttonFor", { name }) : undefined}
      onClick={() => contact.open({ studentProfileId, name, place })}
      className={cn(icon ? "size-11 shrink-0 p-0 text-text-secondary md:size-10" : "h-11 gap-2 px-4 md:dense:h-10", className)}
    >
      <MessageCircle className="size-4" aria-hidden />
      {icon ? null : (label ?? t("button"))}
    </Button>
  );
}

/** **Contacted**: straight to the result and the note. Draws nothing where contacts are not written down. */
export function ContactedButton({ studentProfileId, name, className }: { studentProfileId: string; name: string; className?: string }) {
  const t = useTranslations("ContactWindow");
  const contact = useContactWindow();
  if (!contact?.canMark) return null;
  return (
    <Button
      type="button"
      variant="outline"
      aria-haspopup="dialog"
      aria-label={t("mark.buttonFor", { name })}
      onClick={() => contact.open({ studentProfileId, name, place: { kind: "student" }, only: "contacted" })}
      className={cn("h-11 gap-2 px-4 md:dense:h-10", className)}
    >
      <PhoneOutgoing className="size-4" aria-hidden />
      {t("mark.button")}
    </Button>
  );
}
