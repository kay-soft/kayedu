import type { Metadata } from "next";

import { LegalDocument, legalMetadata } from "@/components/landing/legal-document";

/** The Privacy Policy (GO1, D-GO1-1) — public and static, like `/kayedu`: no data, no session. */
export const dynamic = "error";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return legalMetadata("privacy", (await params).locale);
}

export default async function PrivacyPage({ params }: Props) {
  return <LegalDocument kind="privacy" locale={(await params).locale} />;
}
