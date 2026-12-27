import { getTranslations } from "next-intl/server";

/**
 * "Missing a center?" (GO3B, D-GO3B-5) — under every child selector and in
 * Account → Family. **Every parent sees it, always**, also one who sees
 * everything: shown only when something is closed to them, it would say so.
 * So it takes no prop and reads nothing.
 */
export async function MissingCenterHint() {
  const t = await getTranslations("Family.parent");
  return <p className="text-xs text-text-secondary">{t("missingCenter")}</p>;
}
