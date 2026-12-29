import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { loadPayerWords } from "@/app/[locale]/(admin)/admin/billing/payer-words";
import { DetailRow } from "@/components/shared/field";
import { KayEduLogo } from "@/components/shared/kayedu-logo";
import { PrintToolbar } from "@/components/shared/print-toolbar";
import { Badge } from "@/components/ui/badge";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { receiptNumber } from "@/lib/billing";
import { receiptLines } from "@/lib/billing-messages";
import { branchName } from "@/lib/branch-name";
import { platformPaymentDetail } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { formatMoney } from "@/lib/format";
import { CONTACT_EMAIL } from "@/lib/legal";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";

/**
 * A payment's receipt on paper (D-SUB-7; A6), in the payer's language
 * (`?lang=`, chosen on the payment's page). Every value is the payment's own
 * frozen row. A voided one still prints, marked. It says it is not a tax
 * invoice, and carries no reference, proof or note. Platform admin only.
 */
export default async function PlatformReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requirePlatformAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const found = await platformPaymentDetail(prisma, { actorUserId: admin.id, paymentId: id });
  if (!found.ok || !found.detail) notFound();
  const { payment, payer } = found.detail;
  const lang = query.lang === "en" ? "en" : "ar";
  const [t, { words, method }] = await Promise.all([getTranslations("AdminBilling.receipt"), loadPayerWords(lang)]);
  const number = receiptNumber(payment.receiptNo);
  const voided = payment.voidedAt !== null;
  const lines = receiptLines(
    { ...payment, payer: payer.kind === "center" ? branchName(payer, lang) : displayName(payer, lang), kind: payer.kind },
    words,
    method,
    lang,
  );

  return (
    <>
      <style>{`@page { size: A6; margin: 6mm; }`}</style>

      <PrintToolbar
        title={t("title", { number })}
        hint={t("printHint")}
        printLabel={t("print")}
        backLabel={t("back")}
        backHref={ROUTES.adminBillingPayment(payment.id)}
      />

      <div lang={lang} dir={lang === "ar" ? "rtl" : "ltr"} className="mx-auto w-full max-w-md p-4 sm:p-8 print:max-w-none print:p-0">
        <header className="flex flex-col items-center gap-2 border-b border-border pb-3 text-center">
          <KayEduLogo size="md" />
          <h2 className="text-sm font-semibold text-text-secondary">{words("receiptTitle", { number })}</h2>
          {voided ? <Badge variant="danger">{words("voided")}</Badge> : null}
        </header>

        <section className="mt-3">
          {lines.map((line) => (
            <DetailRow key={line.label} label={line.label}>
              <bdi>{line.value}</bdi>
            </DetailRow>
          ))}
        </section>

        <section className="mt-4 flex items-center justify-between gap-4 rounded-xl border-2 border-text-primary px-4 py-3">
          <span className="text-sm font-semibold text-text-primary">{words("amount")}</span>
          <span className={`text-xl font-bold tabular-nums text-text-primary ${voided ? "line-through" : ""}`}>{formatMoney(payment.amount, lang)}</span>
        </section>

        <footer className="mt-4 flex flex-col gap-1 text-center text-xs text-text-secondary">
          <p>{words("notTax")}</p>
          {CONTACT_EMAIL ? <p dir="ltr">{CONTACT_EMAIL}</p> : null}
        </footer>
      </div>
    </>
  );
}
