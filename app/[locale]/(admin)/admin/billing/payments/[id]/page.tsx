import type { Metadata } from "next";
import { MessageCircle, Printer } from "lucide-react";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { VoidPaymentButton } from "@/app/[locale]/(admin)/admin/billing/billing-dialogs";
import { billingDayLabel } from "@/app/[locale]/(admin)/admin/billing/billing-status";
import { loadPayerWords, receiptHref } from "@/app/[locale]/(admin)/admin/billing/payer-words";
import { AddProofForm, RemoveProofButton } from "@/app/[locale]/(admin)/admin/billing/payment-proof";
import { ReceiptPictureButton } from "@/app/[locale]/(admin)/admin/billing/payments/[id]/receipt-picture";
import { RowActions } from "@/components/shared/action-bar";
import { FormMessage } from "@/components/shared/form-message";
import { AnchorButton, LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { SoftLink } from "@/components/shared/soft-link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { BILLING_LIMITS, receiptNumber } from "@/lib/billing";
import { receiptLines } from "@/lib/billing-messages";
import { branchName } from "@/lib/branch-name";
import { billingContacts, platformPaymentDetail } from "@/lib/db/billing";
import { prisma } from "@/lib/db/client";
import { formatDateTime, formatMoney } from "@/lib/format";
import { mediaUploadsEnabled } from "@/lib/media";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { storageConfigured } from "@/lib/storage";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminBilling");
  return { title: t("receipt.pageTitle") };
}

/**
 * One payment to KayEdu (D-SUB-7, D-SUB-8): its receipt in the payer's language
 * — sent on WhatsApp, saved as a picture or printed — and, for KayEdu only, the
 * proof and notes kept with it. It opens after a payment is recorded, and from
 * the payer's history. Platform admin only.
 */
export default async function AdminBillingPaymentPage({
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
  const { payment, payer, kept } = found.detail;

  const contacts = await billingContacts(prisma, {
    actorUserId: admin.id,
    organizationIds: payer.kind === "center" ? [payer.id] : [],
    userIds: payer.kind === "teacher" ? [payer.id] : [],
  });
  const contact = contacts.get(payer.id);
  const lang = query.lang === "ar" || query.lang === "en" ? query.lang : (contact?.locale ?? "ar");
  const [locale, t, words] = await Promise.all([getLocale(), getTranslations("AdminBilling"), loadPayerWords(lang)]);

  const nameIn = (language: string) => (payer.kind === "center" ? branchName(payer, language) : displayName(payer, language));
  const facts = {
    receiptNo: payment.receiptNo,
    payer: nameIn(lang),
    kind: payer.kind,
    amount: payment.amount,
    method: payment.method,
    periodFrom: payment.periodFrom,
    periodTo: payment.periodTo,
    paidAt: payment.paidAt,
  };
  const lines = receiptLines(facts, words.words, words.method, lang);
  const number = receiptNumber(payment.receiptNo);
  const voided = payment.voidedAt !== null;
  const pictures = mediaUploadsEnabled() && storageConfigured();
  const here = ROUTES.adminBillingPayment(payment.id);

  const record: { label: string; value: React.ReactNode }[] = [
    { label: t("history.recorded"), value: t("history.recordedBy", { name: displayName(payment.recordedBy, locale) }) },
    ...(payment.reference ? [{ label: t("payment.reference"), value: <Ltr>{payment.reference}</Ltr> }] : []),
    ...(voided
      ? [
          {
            label: t("history.voided"),
            value: t("history.voidedBy", {
              name: payment.voidedBy ? displayName(payment.voidedBy, locale) : "—",
              date: formatDateTime(payment.voidedAt!, locale, DEFAULT_TIMEZONE),
            }),
          },
          { label: t("void.reason"), value: <bdi>{payment.voidReason}</bdi> },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("receipt.title", { number })}
        description={t("receipt.description", { name: nameIn(locale), date: billingDayLabel(payment.paidAt, locale) })}
        back={{
          href: payer.kind === "center" ? ROUTES.adminBillingOrganization(payer.id) : ROUTES.adminBillingTeacher(payer.id),
          label: nameIn(locale),
        }}
        meta={voided ? <Badge variant="danger">{t("history.voided")}</Badge> : null}
        action={
          <RowActions>
            {voided ? null : (
              <>
                <AnchorButton href={receiptHref(contact?.phone ?? null, facts, words, lang)} target="_blank" rel="noopener noreferrer" variant="default" className="w-full sm:w-auto">
                  <MessageCircle className="size-4" aria-hidden />
                  {t("receipt.send")}
                </AnchorButton>
                <ReceiptPictureButton
                  lang={lang}
                  title={words.words("receiptTitle", { number })}
                  lines={lines}
                  amountLabel={words.words("amount")}
                  amount={formatMoney(payment.amount, lang)}
                  note={words.words("notTax")}
                  fileName={number}
                />
              </>
            )}
            <LinkButton href={`${ROUTES.adminBillingReceipt(payment.id)}?lang=${lang}`} className="w-full sm:w-auto">
              <Printer className="size-4" aria-hidden />
              {t("receipt.print")}
            </LinkButton>
            {voided ? null : <VoidPaymentButton paymentId={payment.id} amount={payment.amount} premium={payer.kind === "teacher"} />}
          </RowActions>
        }
      />

      {query.proof === "failed" && kept.length === 0 ? <FormMessage>{t("proof.notKept")}</FormMessage> : null}
      {!voided && !contact?.phone ? <FormMessage tone="info">{t("remind.noNumber")}</FormMessage> : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle as="h2">{t("receipt.preview")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <nav aria-label={t("receipt.language")} className={SEGMENTED_GROUP}>
              {(["ar", "en"] as const).map((value) => (
                <SoftLink key={value} href={`${here}?lang=${value}`} aria-current={value === lang ? "true" : undefined} className={segmentClass(value === lang)}>
                  {t(`receipt.languages.${value}`)}
                </SoftLink>
              ))}
            </nav>
            <div lang={lang} dir={lang === "ar" ? "rtl" : "ltr"} className="flex flex-col gap-4 rounded-xl border border-border p-4">
              <p className="text-base font-bold text-text-primary">{words.words("receiptTitle", { number })}</p>
              <dl className="flex flex-col gap-3">
                {lines.map((line) => (
                  <div key={line.label} className="flex flex-col gap-0.5">
                    <dt className="text-xs text-text-secondary">{line.label}</dt>
                    <dd className="text-sm font-medium break-words text-text-primary"><bdi>{line.value}</bdi></dd>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
                  <dt className="text-sm font-semibold text-text-primary">{words.words("amount")}</dt>
                  <dd className={`text-xl font-bold tabular-nums text-text-primary ${voided ? "line-through" : ""}`}>{formatMoney(payment.amount, lang)}</dd>
                </div>
              </dl>
              <p className="text-xs text-text-muted">{words.words("notTax")}</p>
            </div>
          </CardContent>
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle as="h2">{t("proof.title")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <p className="text-sm text-text-secondary">{t("proof.description")}</p>
              {kept.length > 0 ? (
                <ul className="flex flex-col gap-3">
                  {kept.map((proof) => (
                    <li key={proof.id} className="flex flex-col gap-3 rounded-xl border border-border p-3">
                      {proof.hasImage ? (
                        <a href={`/api/payment-proofs/${proof.id}`} target="_blank" rel="noopener noreferrer" className="w-fit rounded-lg focus-ring">
                          {/* eslint-disable-next-line @next/next/no-img-element -- private-media signing route, not optimisable by next/image */}
                          <img src={`/api/payment-proofs/${proof.id}`} alt={t("proof.pictureAlt")} className="max-h-72 max-w-full rounded-lg border border-border object-contain" />
                        </a>
                      ) : null}
                      {proof.note ? (
                        <p className="text-sm break-words whitespace-pre-line text-text-primary">
                          <bdi>{proof.note}</bdi>
                        </p>
                      ) : null}
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-xs text-text-muted">{t("proof.addedAt", { date: formatDateTime(proof.createdAt, locale, DEFAULT_TIMEZONE) })}</span>
                        <RemoveProofButton proofId={proof.id} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-text-muted">{t("proof.empty")}</p>
              )}
              {kept.length < BILLING_LIMITS.proofsMax ? (
                <AddProofForm key={kept.length} paymentId={payment.id} pictures={pictures} />
              ) : (
                <p className="text-sm text-text-secondary">{t("errors.proofsFull")}</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h2">{t("receipt.record")}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-3">
                {record.map((row) => (
                  <div key={row.label} className="flex flex-col gap-0.5">
                    <dt className="text-xs text-text-secondary">{row.label}</dt>
                    <dd className="text-sm break-words text-text-primary">{row.value}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
