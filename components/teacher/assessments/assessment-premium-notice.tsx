import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";

import { ContactKayEduLink } from "@/components/shared/contact-kayedu-link";
import { DEFAULT_PREMIUM_PLAN } from "@/lib/plans";

/**
 * Why a teacher without premium cannot make or change exams and homework
 * (BUG6, D-BUG6-3), what still works (reading, marking, more time for a published
 * one that is open, deleting a draft), and where to subscribe. Shown wherever a
 * create button or the builder would have been. A display only: every writer
 * refuses `premiumRequired` itself (`writeGate`, lib/db/assessments.ts).
 */
export function AssessmentPremiumNotice() {
  const t = useTranslations("TeacherAssessments.premium");
  return (
    <div
      role="status"
      data-assessment-premium
      className="flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning-bg/60 p-4 text-sm text-text-primary"
    >
      <div className="flex items-start gap-3">
        <Lock className="mt-0.5 size-5 shrink-0 text-warning-fg" aria-hidden />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-semibold">{t("title")}</p>
          <p className="text-text-secondary">{t("body")}</p>
        </div>
      </div>
      <ContactKayEduLink plan={DEFAULT_PREMIUM_PLAN} plans />
    </div>
  );
}
