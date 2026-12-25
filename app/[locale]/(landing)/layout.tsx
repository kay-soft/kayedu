import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { AreaMessages } from "@/components/shell/area-messages";

/** What these pages' browser components say (GO4, lib/i18n/client-messages.ts). They are made ahead of time. */
export default async function LandingLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  setRequestLocale((await params).locale);
  return <AreaMessages area="landing">{children}</AreaMessages>;
}
