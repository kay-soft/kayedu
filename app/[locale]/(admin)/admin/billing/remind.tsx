import { MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import { NO_CONTACT, reminderHref, type AllPayerWords } from "@/app/[locale]/(admin)/admin/billing/payer-words";
import { AnchorButton } from "@/components/shared/link-button";
import { trialEndDay, type BillingPlan, type BillingStanding, type OrganizationDue, type PremiumBilling } from "@/lib/billing";
import { branchName } from "@/lib/branch-name";
import type { BillingContact } from "@/lib/db/billing";
import { displayName } from "@/lib/person-name";
import { cn } from "@/lib/utils";

/**
 * **Remind on WhatsApp (D-SUB-9)**: a link that opens a message to the payer,
 * already written in their language. The admin reads it and sends it; the app
 * sends nothing and keeps no trace of it. Shown once something is due within 7
 * days, or was.
 */
export function RemindCenter({
  row,
  contact = NO_CONTACT,
  words,
  todayIso,
  className,
}: {
  row: {
    name: string;
    nameEn: string | null;
    plan: BillingPlan | null;
    due: OrganizationDue | null;
    standing: BillingStanding | null;
    next: { amount: number } | null;
  };
  contact?: BillingContact;
  words: AllPayerWords;
  todayIso: string;
  className?: string;
}) {
  if (!row.plan || !row.due || !row.next || !row.standing || row.standing.status === "PAID_UP") return null;
  const trialEnd = trialEndDay(row.plan, todayIso);
  const facts = {
    kind: "center" as const,
    payer: branchName(row, contact.locale),
    amount: row.next.amount,
    day: trialEnd ?? row.due.nextDue,
    trial: trialEnd !== null,
    past: row.standing.daysUntilDue < 0,
  };
  return <RemindLink href={reminderHref(contact, facts, words)} asks={!contact.phone} className={className} />;
}

export function RemindTeacher({
  row,
  contact = NO_CONTACT,
  words,
  monthPrice,
  className,
}: {
  row: { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null; premium: PremiumBilling | null };
  contact?: BillingContact;
  words: AllPayerWords;
  /** One month of premium at the price in force. */
  monthPrice: number;
  className?: string;
}) {
  if (!row.premium || row.premium.status === "PAID_UP") return null;
  const facts = { kind: "teacher" as const, payer: displayName(row, contact.locale), amount: monthPrice, day: row.premium.endDay, past: row.premium.daysUntilDue <= 0 };
  return <RemindLink href={reminderHref(contact, facts, words)} asks={!contact.phone} className={className} />;
}

function RemindLink({ href, asks, className }: { href: string; asks: boolean; className?: string }) {
  const t = useTranslations("AdminBilling.remind");
  return (
    <AnchorButton href={href} target="_blank" rel="noopener noreferrer" title={t(asks ? "noNumber" : "hint")} className={cn("w-full md:w-auto", className)}>
      <MessageCircle className="size-4" aria-hidden />
      {t("open")}
    </AnchorButton>
  );
}
