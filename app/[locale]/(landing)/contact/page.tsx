import { Suspense } from "react";
import type { Metadata } from "next";
import { Mail, ShieldCheck } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicShell } from "@/components/explore/public-shell";
import { ContactForm, ContactFormFromLink } from "@/components/landing/contact-form";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CONTACT_EMAIL } from "@/lib/legal";
import { ROUTES } from "@/lib/routes";

/**
 * Contact us (BUG6, D-BUG6-5; docs/04 §20.1) — every "contact KayEdu" in the
 * app ends here, with the package chosen by the link (`?plan=`). Static, like
 * the rest of `(landing)`: it reads no data and no session, and it has no
 * action. The form writes an email that the person sends themselves; KayEdu
 * stores nothing from it, and the page says so.
 */
export const dynamic = "error";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "ContactPage" });
  return {
    title: t("title"),
    description: t("description"),
    alternates: { languages: { en: `/en${ROUTES.contact}`, ar: `/ar${ROUTES.contact}` } },
  };
}

export default async function ContactPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("ContactPage");

  return (
    <PublicShell signedIn={null}>
      <PageHeader title={t("title")} description={t("description")} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* The package comes from the address, which only the browser knows: the page itself is made ahead of time. */}
        <Suspense fallback={<ContactForm plan={null} />}>
          <ContactFormFromLink />
        </Suspense>
        <aside className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle as="h2" className="flex items-center gap-2">
                <Mail className="size-5 shrink-0 text-brand" aria-hidden />
                {t("address.title")}
              </CardTitle>
              <CardDescription>{t("address.description")}</CardDescription>
            </CardHeader>
            <CardContent>
              <p dir="ltr" className="text-base font-semibold break-all text-text-primary select-all rtl:text-end">
                {CONTACT_EMAIL}
              </p>
            </CardContent>
          </Card>
          <div className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4 text-sm text-text-secondary">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
            <p>{t("nothingStored")}</p>
          </div>
          <LinkButton href={ROUTES.plans} className="w-full">
            {t("seePlans")}
          </LinkButton>
        </aside>
      </div>
    </PublicShell>
  );
}
