"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";

import type { AuthFormState } from "@/app/[locale]/(auth)/actions";
import { notify } from "@/components/ui/toast";
import { useRouter } from "@/lib/i18n/navigation";

/**
 * Y3 (D-Y03): once a staff invitation is accepted — on the invite page, or by
 * a sign-up that started from its link — say "You're now <role> at <branch>"
 * and go to that branch's home. The toast layer outlives the client
 * navigation, so the sentence is read where the person lands. Once per answer.
 */
export function useAcceptedInvitation(accepted: AuthFormState["accepted"]) {
  const t = useTranslations("Auth.invite");
  const tRoles = useTranslations("Roles");
  const router = useRouter();
  const handled = useRef<AuthFormState["accepted"]>(undefined);

  useEffect(() => {
    if (!accepted || handled.current === accepted) return;
    handled.current = accepted;
    notify("success", t("acceptedToast", { role: tRoles(accepted.role), branch: accepted.branch }));
    router.replace(accepted.href);
  }, [accepted, router, t, tRoles]);
}
