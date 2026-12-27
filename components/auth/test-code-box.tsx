"use client";

import { FlaskConical } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Ltr } from "@/components/shared/ltr";
import { PHONE_CODE } from "@/lib/phone-code/rules";

/**
 * **Test mode (GO2, approved by the founder until the real sender exists).** The
 * WhatsApp message as it will look, with its code, shown on the page because
 * nothing was sent. Rendered only when the server answered with a code, which
 * only `lib/phone-code/screen.ts` does. Delete the two files together to remove
 * test mode (docs/14-whatsapp-setup.md). The words are the template's own:
 * `check:phone-verification` compares them with docs/14.
 */
export function TestCodeBox({ code, onUse }: { code: string; onUse: (code: string) => void }) {
  const t = useTranslations("PhoneCode");
  return (
    <section aria-label={t("testMode")} className="flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning-bg p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-warning-fg">
        <FlaskConical className="size-4 shrink-0" aria-hidden />
        {t("testMode")}
      </p>
      <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-3 text-sm text-text-primary">
        <p>{t.rich("message.body", { code: () => <Ltr className="font-semibold tabular-nums">{code}</Ltr> })}</p>
        <p>{t("message.security")}</p>
        <p className="text-xs text-text-muted">{t("message.expires", { minutes: PHONE_CODE.minutes })}</p>
      </div>
      <Button type="button" variant="outline" className="h-11 w-full" onClick={() => onUse(code)}>
        {t("useCode")}
      </Button>
    </section>
  );
}
