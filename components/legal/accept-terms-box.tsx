"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { FieldError } from "@/components/shared/form-message";
import { Checkbox } from "@/components/ui/checkbox";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/**
 * "I agree to the Terms of Use and the Privacy Policy" (GO1, D-GO1-4) — at
 * sign-up, and when a new final version is published. Required and never ticked
 * for the person. Both pages open in a new tab, so the form stays as typed.
 */
export function AcceptTermsBox({ id, error }: { id: string; error?: string }) {
  const t = useTranslations("Legal");
  const link = (href: string) =>
    function LegalLink(chunks: ReactNode) {
      return (
        <Link href={href} target="_blank" rel="noopener" className="font-medium text-brand underline underline-offset-2">
          {chunks}
          <span className="sr-only"> {t("newTab")}</span>
        </Link>
      );
    };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-11 items-start gap-3 py-1">
        <Checkbox
          id={id}
          name="acceptTerms"
          required
          className="mt-0.5"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <label htmlFor={id} className="min-w-0 cursor-pointer text-sm leading-relaxed text-text-primary">
          {t.rich("accept", { terms: link(ROUTES.terms), privacy: link(ROUTES.privacy) })}
        </label>
      </div>
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </div>
  );
}
