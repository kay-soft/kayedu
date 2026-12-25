import type { Metadata } from "next";

import { LegalDocument, legalMetadata } from "@/components/landing/legal-document";

/** The Terms of Use (GO1, D-GO1-1) — public and static, like `/kayedu`: no data, no session. */
export const dynamic = "error";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return legalMetadata("terms", (await params).locale);
}

export default async function TermsPage({ params }: Props) {
  return <LegalDocument kind="terms" locale={(await params).locale} />;
}
