import { LifeBuoy, LogOut } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { exitSupportAction } from "@/app/[locale]/(admin)/admin/centers/support-actions";
import { formatClockTime } from "@/lib/format";

/**
 * Support mode's banner (Y20, D-Y20; docs/04 §11.51): a red strip across the
 * top of every centre page while KayEdu works in the branch — "Support mode —
 * <branch> — ends 14:30" with **Exit**. Part of the sticky app bar, so it
 * never scrolls away. The end time is the branch's own clock. Exit ends the
 * session (`exitSupportAction`) and lands on the branch's admin page; at the
 * end time the next click finds no session and lands on the admin console.
 */
export async function SupportBanner({ branch, endsAt, timeZone }: { branch: string; endsAt: Date; timeZone: string }) {
  const t = await getTranslations("AdminSupport");
  const locale = await getLocale();
  return (
    <div role="status" className="bg-danger text-danger-on">
      <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 sm:px-6">
        <LifeBuoy className="size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 text-sm font-medium">
          {t("banner", { branch, time: formatClockTime(endsAt, locale, timeZone) })}
          <span className="ms-2 font-normal opacity-90">{t("bannerMoney")}</span>
        </p>
        <form action={exitSupportAction}>
          <input type="hidden" name="locale" value={locale} />
          <button
            type="submit"
            className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-danger-on/60 px-3 text-sm font-semibold transition-ui hover:bg-danger-on/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger-on md:h-9"
          >
            <LogOut className="size-4" aria-hidden />
            {t("exit")}
          </button>
        </form>
      </div>
    </div>
  );
}
