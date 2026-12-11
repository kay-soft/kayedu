import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicShell } from "@/components/explore/public-shell";
import {
  Closing,
  Faq,
  ForCentres,
  ForParents,
  ForStudents,
  ForTeachers,
  Hero,
  HowItWorks,
  Pillars,
} from "@/components/landing/landing-sections";
import { routing } from "@/lib/i18n/routing";
import { ROUTES } from "@/lib/routes";

/**
 * What is KayEdu? (Z14, D-Z14) — the one page anyone can open from an ad or a
 * link: what KayEdu does for centres, teachers, students and parents, and the
 * way to sign up or explore. Public, signed in or not.
 *
 * **Static.** It reads no data and no session (`check:public`): rendered once
 * per locale at build (`dynamic = "error"` fails the build if anything here
 * ever reads a request), so it is served from the edge cache. That is why it
 * is not in the `(public)` group, whose layout reads the session for its
 * header — this page's shell shows the guest links to everyone.
 */
export const dynamic = "error";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Landing.meta" });
  const path = (target: string) => `/${target}${ROUTES.kayedu}`;
  return {
    title: { absolute: t("title") },
    description: t("description"),
    alternates: { languages: Object.fromEntries(routing.locales.map((target) => [target, path(target)])) },
    // The share image is the root's (app/opengraph-image.png); named here because
    // a page's own `openGraph` replaces its parent's.
    openGraph: {
      siteName: "KayEdu",
      type: "website",
      title: t("title"),
      description: t("description"),
      locale: locale === "ar" ? "ar_EG" : "en_US",
      images: [{ url: "/opengraph-image.png", width: 1200, height: 630, alt: t("imageAlt") }],
    },
  };
}

export default async function KayEduPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  return (
    <PublicShell signedIn={null} bleed onKayEdu>
      <Hero />
      <ForCentres />
      <ForTeachers />
      <ForStudents />
      <ForParents />
      <Pillars />
      <HowItWorks />
      <Faq />
      <Closing />
    </PublicShell>
  );
}
